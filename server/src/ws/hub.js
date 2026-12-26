import { WebSocket, WebSocketServer } from "ws";
import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import { buildMatchSnapshot, toBallDto } from "../utils/cricket.js";
import { closePubSub, initPubSub, publishEvent } from "./pubsub.js";

const HEARTBEAT_INTERVAL_MS = 25000;

/** @type {Map<string, Set<{ ws: WebSocket, state: string, liveBuffer: Array<object>, highestSentSeq: number, isAlive: boolean }>>} */
const rooms = new Map();

let wss = null;
let heartbeatTimer = null;

function getOrCreateRoom(matchId) {
  let room = rooms.get(matchId);
  if (!room) {
    room = new Set();
    rooms.set(matchId, room);
  }
  return room;
}

function removeClient(matchId, client) {
  const room = rooms.get(matchId);
  if (!room) return;
  room.delete(client);
  if (room.size === 0) {
    rooms.delete(matchId);
  }
}

function safeSend(ws, serialized) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(serialized);
    return true;
  }
  return false;
}

function parseConnectionParams(rawUrl) {
  const parsed = new URL(rawUrl || "/ws", "http://localhost");
  const matchId = parsed.searchParams.get("matchId")?.trim() || "";
  const sinceRaw = parsed.searchParams.get("since") ?? "0";

  if (!matchId) {
    return { errorCode: 4000, errorReason: "matchId query parameter is required" };
  }

  if (!/^\d+$/.test(sinceRaw)) {
    return { errorCode: 4000, errorReason: "since must be a non-negative integer" };
  }

  const since = Number(sinceRaw);
  if (!Number.isSafeInteger(since) || since < 0) {
    return { errorCode: 4000, errorReason: "since must be a non-negative integer" };
  }

  return { matchId, since };
}

/**
 * Deliver an event object to local WebSocket room sockets.
 * Serializes JSON once per broadcast for live clients; buffers for replaying clients.
 */
export function deliverLocal(matchId, payloadObj) {
  const room = rooms.get(matchId);
  if (!room || room.size === 0) {
    return;
  }

  let serialized = null;

  for (const client of room) {
    if (client.ws.readyState !== WebSocket.OPEN) {
      continue;
    }

    if (client.state === "replaying") {
      client.liveBuffer.push(payloadObj);
      continue;
    }

    if (serialized === null) {
      serialized = JSON.stringify(payloadObj);
    }
    safeSend(client.ws, serialized);
  }
}

/**
 * Broadcast an event locally and publish to Redis Pub/Sub for sibling instances.
 */
export function broadcast(matchId, payloadObj) {
  deliverLocal(matchId, payloadObj);
  void publishEvent(matchId, payloadObj);
}

async function handleConnection(ws, req) {
  const params = parseConnectionParams(req.url);
  if (params.errorCode) {
    ws.close(params.errorCode, params.errorReason);
    return;
  }

  const { matchId, since } = params;

  const client = {
    ws,
    state: "replaying",
    liveBuffer: [],
    highestSentSeq: since,
    isAlive: true,
  };

  ws.on("pong", () => {
    client.isAlive = true;
  });

  ws.on("error", () => {
    removeClient(matchId, client);
  });

  ws.on("close", () => {
    removeClient(matchId, client);
  });

  let matchDoc;
  try {
    matchDoc = await Match.findOne({ matchId }).lean();
  } catch {
    if (ws.readyState === WebSocket.OPEN) {
      ws.close(1011, "Database lookup failed");
    }
    return;
  }

  if (!matchDoc) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.close(4004, "Match not found");
    }
    return;
  }

  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }

  // Register client BEFORE querying replay balls so concurrent broadcasts enter liveBuffer
  const room = getOrCreateRoom(matchId);
  room.add(client);

  let missedBalls;
  let latestMatch;
  try {
    missedBalls = await Ball.find({ matchId, seq: { $gt: since } })
      .sort({ seq: 1 })
      .lean();
    latestMatch = await Match.findOne({ matchId }).lean();
  } catch {
    removeClient(matchId, client);
    if (ws.readyState === WebSocket.OPEN) {
      ws.close(1011, "Replay query failed");
    }
    return;
  }

  if (ws.readyState !== WebSocket.OPEN) {
    removeClient(matchId, client);
    return;
  }

  // Step 3: Replay missed balls strictly ascending
  for (const ball of missedBalls) {
    if (ws.readyState !== WebSocket.OPEN) {
      removeClient(matchId, client);
      return;
    }
    if (ball.seq > client.highestSentSeq) {
      safeSend(
        ws,
        JSON.stringify({
          type: "ball",
          seq: ball.seq,
          ball: toBallDto(ball),
        })
      );
      client.highestSentSeq = ball.seq;
    }
  }

  // Step 4: Drain liveBuffer synchronously — balls sorted ASC & deduped, then lifecycle events
  const bufferedBalls = [];
  const bufferedLifecycle = [];
  for (const evt of client.liveBuffer) {
    if (evt?.type === "ball") {
      bufferedBalls.push(evt);
    } else if (evt) {
      bufferedLifecycle.push(evt);
    }
  }
  client.liveBuffer.length = 0;

  bufferedBalls.sort((a, b) => a.seq - b.seq);
  let latestScorecard = latestMatch ? buildMatchSnapshot(latestMatch) : null;

  for (const evt of bufferedBalls) {
    if (evt.seq > client.highestSentSeq) {
      safeSend(ws, JSON.stringify(evt));
      client.highestSentSeq = evt.seq;
    }
    if (evt.scorecard) {
      latestScorecard = evt.scorecard;
    }
  }

  for (const evt of bufferedLifecycle) {
    safeSend(ws, JSON.stringify(evt));
    if (evt.scorecard) {
      latestScorecard = evt.scorecard;
    }
  }

  // Step 5 & 6: Transition to live and emit snapshot (without seq)
  client.state = "live";
  if (latestScorecard && ws.readyState === WebSocket.OPEN) {
    safeSend(
      ws,
      JSON.stringify({
        type: "snapshot",
        matchId,
        scorecard: latestScorecard,
      })
    );
  }
}

/**
 * Attach native WebSocketServer to the existing Node HTTP server at /ws.
 */
export function initWsHub(server) {
  if (wss) {
    return wss;
  }

  wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("error", (err) => {
    console.error("[ws] WebSocketServer error:", err.message || err);
  });
  wss.on("connection", (ws, req) => {
    void handleConnection(ws, req);
  });

  heartbeatTimer = setInterval(() => {
    for (const [matchId, room] of rooms.entries()) {
      for (const client of room) {
        if (!client.isAlive) {
          client.ws.terminate();
          removeClient(matchId, client);
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  heartbeatTimer.unref?.();
  void initPubSub((matchId, payload) => deliverLocal(matchId, payload));
  return wss;
}

/**
 * Close heartbeat timer, disconnect all active sockets, and shut down the WS server.
 */
export async function closeWsHub() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  for (const room of rooms.values()) {
    for (const client of room) {
      try {
        client.ws.terminate();
      } catch {
        // ignore close errors during shutdown
      }
    }
    room.clear();
  }
  rooms.clear();

  if (wss) {
    const activeWss = wss;
    wss = null;
    await new Promise((resolve) => activeWss.close(() => resolve()));
  }
  await closePubSub();
}
