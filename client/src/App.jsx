import { useCallback, useEffect, useState } from "react";
import AuthPanel from "./components/AuthPanel.jsx";
import {
  checkAdminAccess,
  clearToken,
  fetchCurrentUser,
  fetchHealth,
  getToken,
} from "./lib/api.js";

export default function App() {
  const [health, setHealth] = useState({ state: "checking", detail: "Checking API..." });
  const [user, setUser] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [rbacResult, setRbacResult] = useState(null);
  const [rbacLoading, setRbacLoading] = useState(false);

  const loadHealth = useCallback(async () => {
    setHealth({ state: "checking", detail: "Checking API..." });
    try {
      const data = await fetchHealth();
      if (data?.status === "ok") {
        setHealth({ state: "ok", detail: "API Online" });
      } else {
        setHealth({ state: "error", detail: "Unexpected health payload" });
      }
    } catch (err) {
      setHealth({
        state: "error",
        detail: err.message || "API Unreachable",
      });
    }
  }, []);

  useEffect(() => {
    loadHealth();

    async function restoreSession() {
      const token = getToken();
      if (!token) {
        setSessionLoading(false);
        return;
      }

      try {
        const data = await fetchCurrentUser();
        setUser(data.user);
      } catch {
        clearToken();
        setUser(null);
      } finally {
        setSessionLoading(false);
      }
    }

    restoreSession();
  }, [loadHealth]);

  function handleLogout() {
    clearToken();
    setUser(null);
    setRbacResult(null);
  }

  async function handleAdminCheck() {
    setRbacLoading(true);
    setRbacResult(null);
    try {
      const data = await checkAdminAccess();
      setRbacResult({
        allowed: true,
        status: 200,
        message: data.message || "Admin access granted",
      });
    } catch (err) {
      setRbacResult({
        allowed: false,
        status: err.status || 403,
        message: err.message || "Access denied",
      });
    } finally {
      setRbacLoading(false);
    }
  }

  const healthStyles =
    health.state === "ok"
      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
      : health.state === "error"
        ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
        : "border-amber-500/40 bg-amber-500/15 text-amber-300";

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800/80 bg-slate-900/70 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 font-bold text-slate-950 shadow-sm shadow-emerald-500/30"
            >
              KL
            </span>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white sm:text-lg">
                Krikbuzz Live
              </h1>
              <p className="text-xs text-slate-400">
                Day 1 Foundation &amp; Auth Shell
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadHealth}
            title="Refresh API health"
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition hover:opacity-90 ${healthStyles}`}
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${
                health.state === "ok"
                  ? "bg-emerald-400"
                  : health.state === "error"
                    ? "bg-rose-400"
                    : "bg-amber-400"
              }`}
            />
            <span>{health.detail}</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6">
        {sessionLoading ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-300">
            Restoring session...
          </div>
        ) : user ? (
          <section
            aria-labelledby="session-heading"
            className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 shadow-xl shadow-black/30 sm:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-emerald-400">
                  Authenticated Session
                </p>
                <h2
                  id="session-heading"
                  className="mt-1 text-xl font-semibold text-white"
                >
                  {user.name}
                </h2>
                <p className="text-sm text-slate-400">{user.email}</p>
              </div>

              <span
                className={`rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wide ${
                  user.role === "admin"
                    ? "bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40"
                    : "bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/40"
                }`}
              >
                Role: {user.role}
              </span>
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleAdminCheck}
                disabled={rbacLoading}
                className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:opacity-60"
              >
                {rbacLoading ? "Testing..." : "Test Admin RBAC"}
              </button>

              <button
                type="button"
                onClick={handleLogout}
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-500/20 focus:outline-none focus:ring-2 focus:ring-rose-400"
              >
                Log Out
              </button>
            </div>

            {rbacResult && (
              <div
                role="status"
                aria-live="polite"
                className={`mt-4 rounded-xl border px-3.5 py-2.5 text-sm ${
                  rbacResult.allowed
                    ? "border-emerald-500/40 bg-emerald-950/60 text-emerald-200"
                    : "border-amber-500/40 bg-amber-950/60 text-amber-200"
                }`}
              >
                <span className="font-semibold">HTTP {rbacResult.status}:</span>{" "}
                {rbacResult.message}
              </div>
            )}
          </section>
        ) : (
          <AuthPanel onAuthenticated={(authedUser) => setUser(authedUser)} />
        )}

        <section
          aria-labelledby="roadmap-heading"
          className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5"
        >
          <h2 id="roadmap-heading" className="text-sm font-semibold text-white">
            Day 1 Milestone Active
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            MongoDB schemas, seed data, JWT auth, and server RBAC are wired.
            Live ball-by-ball WebSocket streaming, over predictions, fan chat,
            and AI match insights arrive in Days 2–4.
          </p>
        </section>
      </main>
    </div>
  );
}
