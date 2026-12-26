import crypto from "node:crypto";
import { createClient } from "redis";
import { env } from "../config/env.js";

const MATCH_EVENTS_CHANNEL = "krikbuzz:match_events";

export const INSTANCE_ID = env.INSTANCE_ID || crypto.randomUUID();

let pubClient = null;
let subClient = null;
let ready = false;

/**
 * Initialize Redis Pub/Sub publisher and dedicated RESP2 subscriber clients.
 * No-ops gracefully when REDIS_URL is unset (single-node mode).
 */
export async function initPubSub(onRemoteEvent) {
  if (!env.REDIS_URL) {
    return { enabled: false, instanceId: INSTANCE_ID };
  }

  if (ready) {
    return { enabled: true, instanceId: INSTANCE_ID };
  }

  try {
    pubClient = createClient({ url: env.REDIS_URL });
    subClient = pubClient.duplicate();

    pubClient.on("error", (err) => {
      console.error("[redis:pub] Client error:", err?.message || err);
    });
    subClient.on("error", (err) => {
      console.error("[redis:sub] Client error:", err?.message || err);
    });

    await Promise.all([pubClient.connect(), subClient.connect()]);

    await subClient.subscribe(MATCH_EVENTS_CHANNEL, (rawMessage) => {
      try {
        const msg = JSON.parse(rawMessage);
        if (!msg || msg.origin === INSTANCE_ID || !msg.matchId || !msg.payload) {
          return;
        }
        onRemoteEvent?.(msg.matchId, msg.payload);
      } catch (err) {
        console.error("[redis:sub] Message parse failed:", err?.message || err);
      }
    });

    ready = true;
    console.log(`[redis] Pub/Sub connected (instance=${INSTANCE_ID})`);
    return { enabled: true, instanceId: INSTANCE_ID };
  } catch (err) {
    console.error(
      "[redis] Failed to initialize Pub/Sub; running in local single-node mode:",
      err?.message || err
    );
    await closePubSub();
    return { enabled: false, instanceId: INSTANCE_ID };
  }
}

/**
 * Publish a match event to sibling API instances over Redis.
 */
export async function publishEvent(matchId, payloadObj) {
  if (!ready || !pubClient?.isReady) {
    return;
  }

  try {
    await pubClient.publish(
      MATCH_EVENTS_CHANNEL,
      JSON.stringify({
        origin: INSTANCE_ID,
        matchId,
        payload: payloadObj,
      })
    );
  } catch (err) {
    console.error("[redis:pub] Publish failed:", err?.message || err);
  }
}

/**
 * Return the active Redis publisher client when connected, or null in single-node mode.
 */
export function getRedisClient() {
  return ready && pubClient?.isReady ? pubClient : null;
}

/**
 * Gracefully close Redis subscriber and publisher connections.
 */
export async function closePubSub() {
  ready = false;
  const clients = [subClient, pubClient];
  subClient = null;
  pubClient = null;

  await Promise.all(
    clients.map(async (client) => {
      if (!client) return;
      try {
        if (client.isOpen) {
          await client.quit();
        }
      } catch {
        try {
          client.destroy();
        } catch {
          // ignore close errors
        }
      }
    })
  );
}
