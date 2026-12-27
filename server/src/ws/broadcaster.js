const defaultBroadcast = () => {};
const defaultGetRedisClient = () => null;
const defaultWaitUntil = (promise) => {
  void Promise.resolve(promise).catch(() => {});
};

let activeBroadcast = defaultBroadcast;
let activeGetRedisClient = defaultGetRedisClient;
let activeWaitUntil = defaultWaitUntil;

export function setBroadcastHandler(handler) {
  activeBroadcast = typeof handler === "function" ? handler : defaultBroadcast;
}

export function broadcast(matchId, payloadObj) {
  activeBroadcast(matchId, payloadObj);
}

export function setRedisClientGetter(getter) {
  activeGetRedisClient =
    typeof getter === "function" ? getter : defaultGetRedisClient;
}

export function getRedisClient() {
  return activeGetRedisClient();
}

export function setWaitUntilHandler(handler) {
  activeWaitUntil = typeof handler === "function" ? handler : defaultWaitUntil;
}

export function scheduleBackground(promise) {
  activeWaitUntil(promise);
}

export function parseWsConnectionParams(rawUrl) {
  const parsed = new URL(rawUrl || "/ws", "http://localhost");
  const matchId = parsed.searchParams.get("matchId")?.trim() || "";
  const sinceRaw = parsed.searchParams.get("since") ?? "0";

  if (!matchId) {
    return {
      errorCode: 4000,
      errorReason: "matchId query parameter is required",
    };
  }

  if (!/^\d+$/.test(sinceRaw)) {
    return {
      errorCode: 4000,
      errorReason: "since must be a non-negative integer",
    };
  }

  const since = Number(sinceRaw);
  if (!Number.isSafeInteger(since) || since < 0) {
    return {
      errorCode: 4000,
      errorReason: "since must be a non-negative integer",
    };
  }

  return { matchId, since };
}
