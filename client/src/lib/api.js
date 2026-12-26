function resolveApiBase(rawValue) {
  const cleaned = (rawValue || "/api").trim().replace(/\/+$/, "");
  if (!cleaned) return "/api";
  if (/^https?:\/\//i.test(cleaned)) {
    const parsed = new URL(cleaned);
    if (!parsed.pathname || parsed.pathname === "/") {
      parsed.pathname = "/api";
    }
    return parsed.toString().replace(/\/+$/, "");
  }
  return cleaned;
}

const API_BASE = resolveApiBase(import.meta.env.VITE_API_URL);
const TOKEN_STORAGE_KEY = "krikbuzz_auth_token";

export class ApiError extends Error {
  constructor(message, status, details = [], extra = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
    this.code = extra.code || null;
    this.reason = extra.reason || null;
    this.retryAfterSec = extra.retryAfterSec || null;
  }
}

export function getToken() {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setToken(token) {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

export function clearToken() {
  setToken(null);
}

export async function apiRequest(path, options = {}) {
  const normalizedPath = `/${String(path || "").replace(/^\/+/, "")}`;
  const token = getToken();

  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };

  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE}${normalizedPath}`, {
    ...options,
    headers,
  });

  let payload = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    payload = await response.json();
  } else {
    const text = await response.text();
    payload = text ? { error: text } : null;
  }

  if (!response.ok) {
    const message =
      payload?.error ||
      payload?.message ||
      `Request failed with status ${response.status}`;
    throw new ApiError(message, response.status, payload?.details || [], {
      code: payload?.code,
      reason: payload?.reason,
      retryAfterSec: payload?.retryAfterSec,
    });
  }

  return payload;
}

export function fetchHealth() {
  return apiRequest("/health", { method: "GET" });
}

export function signupUser({ name, email, password }) {
  return apiRequest("/auth/signup", {
    method: "POST",
    body: JSON.stringify({ name, email, password }),
  });
}

export function loginUser({ email, password }) {
  return apiRequest("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function fetchCurrentUser() {
  return apiRequest("/auth/me", { method: "GET" });
}

export function checkAdminAccess() {
  return apiRequest("/auth/admin-check", { method: "GET" });
}

export function fetchMatches() {
  return apiRequest("/matches", { method: "GET" });
}

export function fetchMatch(matchId = "demo") {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}`, { method: "GET" });
}

export function fetchMatchBalls(matchId = "demo", since = 0) {
  return apiRequest(
    `/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(String(since))}`,
    { method: "GET" }
  );
}

export function fetchMatchSummaries(matchId = "demo") {
  return apiRequest(
    `/matches/${encodeURIComponent(matchId)}/summaries`,
    { method: "GET" }
  );
}

export function simulateMatchBall(matchId = "demo", payload = {}) {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/simulate`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getMatchWsUrl(matchId = "demo", since = 0) {
  const query = `matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
  const configuredWs = import.meta.env.VITE_WS_URL?.trim();

  if (configuredWs) {
    const base = configuredWs.replace(/\/+$/, "");
    const url = new URL(base);
    if (!url.pathname || url.pathname === "/") {
      url.pathname = "/ws";
    }
    url.searchParams.set("matchId", matchId);
    url.searchParams.set("since", String(since));
    return url.toString();
  }

  if (/^https?:\/\//i.test(API_BASE)) {
    const url = new URL(API_BASE);
    const wsProtocol = url.protocol === "https:" ? "wss:" : "ws:";
    return `${wsProtocol}//${url.host}/ws?${query}`;
  }
  const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${wsProtocol}//${window.location.host}/ws?${query}`;
}

export function submitPrediction(matchId = "demo", { innings, over, bucket }) {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: "POST",
    body: JSON.stringify({ innings, over, bucket }),
  });
}

export function fetchMyPredictions(matchId = "demo") {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/predictions/me`, {
    method: "GET",
  });
}

export function fetchLeaderboard(matchId = "demo", scope = "round") {
  return apiRequest(
    `/matches/${encodeURIComponent(matchId)}/leaderboard?scope=${encodeURIComponent(scope)}`,
    { method: "GET" }
  );
}

export function fetchChatMessages(matchId = "demo", limit = 50) {
  return apiRequest(
    `/matches/${encodeURIComponent(matchId)}/chat?limit=${encodeURIComponent(String(limit))}`,
    { method: "GET" }
  );
}

export function postChatMessage(matchId = "demo", { text }) {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/chat`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

export function askMatch(matchId = "demo", { question }) {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/ask`, {
    method: "POST",
    body: JSON.stringify({ question }),
  });
}
