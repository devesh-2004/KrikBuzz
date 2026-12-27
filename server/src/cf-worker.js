import { DurableObject } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
import http from "node:http";
import mongoose from "mongoose";
import app from "./app.js";
import { connectDB } from "./config/db.js";
import { env, syncWorkerEnv } from "./config/env.js";
import { Match } from "./models/Match.js";
import { warnIfLlmUnconfigured } from "./services/llm.service.js";
import { runSimulatorTick } from "./services/simulator.service.js";
import {
  parseWsConnectionParams,
  setBroadcastHandler,
  setWaitUntilHandler,
} from "./ws/broadcaster.js";
import { executeWsReplay } from "./ws/replay.js";

const INTERNAL_PORT = 8787;
const ACTIVE_WINDOW_MS = 45000;
const LAST_ACTIVITY_STORAGE_KEY = "last_activity_at";

let nodeServerStarted = false;
let dbConnectPromise = null;

function ensureNodeExpressServer() {
  if (nodeServerStarted) return;
  const server = http.createServer(app);
  server.listen(INTERNAL_PORT);
  nodeServerStarted = true;
}

async function ensureMongooseConnected() {
  if (mongoose.connection.readyState === 1) {
    return;
  }
  if (!dbConnectPromise) {
    dbConnectPromise = connectDB(env.MONGODB_URI).finally(() => {
      dbConnectPromise = null;
    });
  }
  await dbConnectPromise;
}

/**
 * Free-tier Cloudflare SQLite Durable Object hosting the Express API,
 * persistent Mongoose Atlas connection, WebSocket rooms, and demo simulator alarm.
 */
export class KrikbuzzEngine extends DurableObject {
  constructor(ctx, workerEnv) {
    super(ctx, workerEnv);
    this.rooms = new Map();
    this.clientBySocket = new Map();
    this.lastActivityAt = 0;

    if (workerEnv?.MONGODB_URI && workerEnv?.JWT_SECRET) {
      syncWorkerEnv(workerEnv);
    }

    setBroadcastHandler((matchId, payloadObj) => {
      this.broadcastToMatch(matchId, payloadObj);
    });
    setWaitUntilHandler((promise) => {
      this.ctx.waitUntil(Promise.resolve(promise).catch(() => {}));
    });

    try {
      this.ctx.setWebSocketAutoResponse(
        new WebSocketRequestResponsePair("ping", "pong")
      );
    } catch {
      // ignore if unsupported in test environment
    }

    // Rehydrate surviving hibernated WebSocket clients into local room maps
    for (const ws of this.ctx.getWebSockets()) {
      const meta = ws.deserializeAttachment?.();
      if (meta?.matchId) {
        this.registerClient(meta.matchId, {
          ws,
          matchId: meta.matchId,
          state: "live",
          liveBuffer: [],
          highestSentSeq: Number(meta.highestSentSeq || 0),
        });
      }
    }
  }

  registerClient(matchId, client) {
    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    room.add(client);
    this.clientBySocket.set(client.ws, client);
  }

  unregisterSocket(ws) {
    const client = this.clientBySocket.get(ws);
    if (!client) return;
    this.clientBySocket.delete(ws);
    const room = this.rooms.get(client.matchId);
    if (room) {
      room.delete(client);
      if (room.size === 0) {
        this.rooms.delete(client.matchId);
      }
    }
  }

  broadcastToMatch(matchId, payloadObj) {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) {
      return;
    }

    let serialized = null;
    for (const client of room) {
      if (client.ws.readyState !== 1) {
        continue;
      }
      if (client.state === "replaying") {
        client.liveBuffer.push(payloadObj);
        continue;
      }
      if (serialized === null) {
        serialized = JSON.stringify(payloadObj);
      }
      try {
        client.ws.send(serialized);
        if (payloadObj?.type === "ball" && typeof payloadObj.seq === "number") {
          client.highestSentSeq = Math.max(client.highestSentSeq, payloadObj.seq);
          client.ws.serializeAttachment?.({
            matchId: client.matchId,
            highestSentSeq: client.highestSentSeq,
          });
        }
      } catch {
        this.unregisterSocket(client.ws);
      }
    }
  }

  async ensureInitialized() {
    syncWorkerEnv(this.env);
    ensureNodeExpressServer();
    await ensureMongooseConnected();
    warnIfLlmUnconfigured();
  }

  async markActivityAndScheduleAlarm() {
    if (!env.ENABLE_SIMULATOR) return;
    this.lastActivityAt = Date.now();
    await this.ctx.storage.put(LAST_ACTIVITY_STORAGE_KEY, this.lastActivityAt);
    const existingAlarm = await this.ctx.storage.getAlarm();
    if (!existingAlarm) {
      await this.ctx.storage.setAlarm(Date.now() + env.SIM_INTERVAL_MS);
    }
  }

  async handleWsUpgrade(url) {
    const params = parseWsConnectionParams(`${url.pathname}${url.search}`);
    const pair = new WebSocketPair();
    const [clientWs, serverWs] = Object.values(pair);

    if (params.errorCode) {
      this.ctx.acceptWebSocket(serverWs);
      serverWs.close(params.errorCode, params.errorReason);
      return new Response(null, { status: 101, webSocket: clientWs });
    }

    const { matchId, since } = params;
    let matchDoc;
    try {
      matchDoc = await Match.findOne({ matchId }).lean();
    } catch {
      this.ctx.acceptWebSocket(serverWs);
      serverWs.close(1011, "Database lookup failed");
      return new Response(null, { status: 101, webSocket: clientWs });
    }

    if (!matchDoc) {
      this.ctx.acceptWebSocket(serverWs);
      serverWs.close(4004, "Match not found");
      return new Response(null, { status: 101, webSocket: clientWs });
    }

    const client = {
      ws: serverWs,
      matchId,
      state: "replaying",
      liveBuffer: [],
      highestSentSeq: since,
    };

    this.ctx.acceptWebSocket(serverWs, [matchId]);
    this.registerClient(matchId, client);

    try {
      const ok = await executeWsReplay({
        matchId,
        since,
        client,
        sendText: (text) => serverWs.send(text),
        isOpen: () => serverWs.readyState === 1,
      });

      if (!ok) {
        this.unregisterSocket(serverWs);
      } else {
        serverWs.serializeAttachment?.({
          matchId,
          highestSentSeq: client.highestSentSeq,
        });
      }
    } catch {
      this.unregisterSocket(serverWs);
      try {
        serverWs.close(1011, "Replay query failed");
      } catch {
        // ignore close error
      }
    }

    await this.markActivityAndScheduleAlarm();
    return new Response(null, { status: 101, webSocket: clientWs });
  }

  async fetch(request) {
    await this.ensureInitialized();
    const url = new URL(request.url);

    if (url.pathname === "/ws") {
      return this.handleWsUpgrade(url);
    }

    if (url.pathname.startsWith("/api/matches")) {
      await this.markActivityAndScheduleAlarm();
    }

    return handleAsNodeRequest(INTERNAL_PORT, request);
  }

  async webSocketMessage(ws, message) {
    if (message === "ping") {
      ws.send("pong");
    }
  }

  async webSocketClose(ws) {
    this.unregisterSocket(ws);
  }

  async webSocketError(ws) {
    this.unregisterSocket(ws);
  }

  async alarm() {
    await this.ensureInitialized();
    if (!env.ENABLE_SIMULATOR) {
      return;
    }

    const storedLastActivity =
      (await this.ctx.storage.get(LAST_ACTIVITY_STORAGE_KEY)) || 0;
    const recentActivity =
      Math.max(this.lastActivityAt, Number(storedLastActivity)) +
        ACTIVE_WINDOW_MS >
      Date.now();
    const hasConnectedClients = this.ctx.getWebSockets().length > 0;

    if (!hasConnectedClients && !recentActivity) {
      return;
    }

    await runSimulatorTick();

    if (this.ctx.getWebSockets().length > 0 || recentActivity) {
      await this.ctx.storage.setAlarm(Date.now() + env.SIM_INTERVAL_MS);
    }
  }
}

export default {
  async fetch(request, workerEnv) {
    const url = new URL(request.url);

    if (
      url.pathname === "/ws" &&
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    ) {
      return new Response("Expected Upgrade: websocket", { status: 426 });
    }

    const id = workerEnv.KRIKBUZZ_ENGINE.idFromName("krikbuzz-live-primary");
    const stub = workerEnv.KRIKBUZZ_ENGINE.get(id);
    return stub.fetch(request);
  },
};
