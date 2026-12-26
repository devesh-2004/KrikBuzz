import { useCallback, useEffect, useRef, useState } from "react";
import AdminSimulateBar from "./components/AdminSimulateBar.jsx";
import AskPanel from "./components/AskPanel.jsx";
import AuthModal from "./components/AuthModal.jsx";
import BallFeed from "./components/BallFeed.jsx";
import ChatPanel from "./components/ChatPanel.jsx";
import InningsSummaryCard from "./components/InningsSummaryCard.jsx";
import LeaderboardPanel from "./components/LeaderboardPanel.jsx";
import LiveScoreboard from "./components/LiveScoreboard.jsx";
import PredictionPanel from "./components/PredictionPanel.jsx";
import { useMatchSocket } from "./hooks/useMatchSocket.js";
import {
  clearToken,
  fetchCurrentUser,
  fetchMyPredictions,
  getToken,
} from "./lib/api.js";

const TABS = [
  { id: "live", label: "Live" },
  { id: "predict", label: "Predict" },
  { id: "leaderboard", label: "Leaderboard" },
  { id: "chat", label: "Chat" },
  { id: "ask", label: "Ask" },
];

export default function App() {
  const [user, setUser] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("live");
  const [predictions, setPredictions] = useState([]);
  const [wicketNotificationsEnabled, setWicketNotificationsEnabled] = useState(false);
  const tabRefs = useRef([]);

  const notificationsSupported =
    typeof window !== "undefined" && "Notification" in window;

  const {
    match,
    balls,
    summaries,
    leaderboard,
    lastScoredInfo,
    chatMessages,
    wsStatus,
    lastSeq,
    initialLoading,
    initialError,
    lastHighlight,
    liveAnnouncement,
    offlineSavedAt,
    reconnectNow,
    appendChatMessage,
    setPredictionsSyncCallback,
  } = useMatchSocket({
    matchId: "demo",
    user,
    wicketNotificationsEnabled,
  });

  useEffect(() => {
    setPredictionsSyncCallback(setPredictions);
  }, [setPredictionsSyncCallback]);

  useEffect(() => {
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

    void restoreSession();
  }, []);

  useEffect(() => {
    if (!user) {
      setPredictions([]);
      return;
    }

    let cancelled = false;
    fetchMyPredictions("demo")
      .then((data) => {
        if (!cancelled && Array.isArray(data?.predictions)) {
          setPredictions(data.predictions);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [user]);

  function handleLogout() {
    clearToken();
    setUser(null);
    setPredictions([]);
  }

  async function handleToggleWicketNotifications() {
    if (!notificationsSupported) return;
    if (wicketNotificationsEnabled) {
      setWicketNotificationsEnabled(false);
      return;
    }

    if (Notification.permission === "granted") {
      setWicketNotificationsEnabled(true);
      return;
    }

    if (Notification.permission !== "denied") {
      const permission = await Notification.requestPermission();
      if (permission === "granted") {
        setWicketNotificationsEnabled(true);
      }
    }
  }

  const handleTabKeyDown = useCallback((event, index) => {
    let nextIndex = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      setActiveTab(TABS[nextIndex].id);
      tabRefs.current[nextIndex]?.focus();
    }
  }, []);

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-900/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500 font-bold text-slate-950 shadow-sm shadow-emerald-500/30"
            >
              KL
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold tracking-tight text-white sm:text-base">
                Krikbuzz Live
              </h1>
              <p className="truncate text-[11px] text-slate-400">
                Real-Time Cricket Centre
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {wsStatus !== "live" && (
              <button
                type="button"
                onClick={reconnectNow}
                aria-label="Retry live connection"
                className="min-h-[44px] rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
              >
                Retry
              </button>
            )}

            <button
              type="button"
              disabled={!notificationsSupported}
              aria-pressed={wicketNotificationsEnabled}
              aria-label={
                wicketNotificationsEnabled
                  ? "Disable wicket notifications"
                  : "Enable wicket notifications"
              }
              title={
                notificationsSupported
                  ? wicketNotificationsEnabled
                    ? "Wicket alerts on"
                    : "Enable browser wicket alerts"
                  : "Browser notifications unavailable"
              }
              onClick={() => void handleToggleWicketNotifications()}
              className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:opacity-45 ${
                wicketNotificationsEnabled
                  ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
                  : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
            >
              {wicketNotificationsEnabled ? "Alerts: On" : "Alerts"}
            </button>

            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              {sessionLoading
                ? "..."
                : user
                  ? `${user.name.split(" ")[0]} (${user.role})`
                  : "Sign In"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 px-3 py-4 sm:px-4 sm:py-6">
        {wsStatus === "offline" && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/40 bg-amber-950/50 px-4 py-3 text-xs text-amber-200"
          >
            <span>
              Offline — showing last cached scorecard
              {offlineSavedAt
                ? ` (${new Date(offlineSavedAt).toLocaleTimeString()})`
                : ""}
            </span>
            <button
              type="button"
              onClick={reconnectNow}
              className="min-h-[36px] rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1 font-semibold text-amber-100 hover:bg-amber-500/30"
            >
              Retry
            </button>
          </div>
        )}

        {initialError && wsStatus !== "offline" && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-xs text-rose-200"
          >
            <span>{initialError}</span>
            <button
              type="button"
              onClick={reconnectNow}
              className="min-h-[36px] rounded-lg border border-rose-400/50 bg-rose-500/20 px-3 py-1 font-semibold text-rose-100 hover:bg-rose-500/30"
            >
              Retry
            </button>
          </div>
        )}

        <LiveScoreboard
          match={match}
          balls={balls}
          wsStatus={wsStatus}
          lastSeq={lastSeq}
          loading={initialLoading}
          lastHighlight={lastHighlight}
          liveAnnouncement={liveAnnouncement}
          onRetry={reconnectNow}
        />

        {user?.role === "admin" && <AdminSimulateBar matchId="demo" />}

        <nav aria-label="Match centre sections">
          <div
            role="tablist"
            aria-label="Match tabs"
            className="grid grid-cols-5 gap-1 rounded-2xl border border-slate-800 bg-slate-900/90 p-1"
          >
            {TABS.map((tab, index) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[index] = el;
                  }}
                  id={`tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                  className={`min-h-[44px] rounded-xl px-1.5 py-2 text-center text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 sm:text-sm ${
                    selected
                      ? "bg-emerald-500 text-slate-950 shadow-sm"
                      : "text-slate-300 hover:bg-slate-800/70 hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </nav>

        <div
          role="tabpanel"
          id={`panel-${activeTab}`}
          aria-labelledby={`tab-${activeTab}`}
        >
          {activeTab === "live" && (
            <div className="space-y-4">
              <InningsSummaryCard summaries={summaries} />
              <BallFeed balls={balls} loading={initialLoading} />
            </div>
          )}

          {activeTab === "predict" && (
            <PredictionPanel
              matchId="demo"
              match={match}
              user={user}
              predictions={predictions}
              onPredictionCreated={(pred) =>
                setPredictions((prev) => [...prev, pred])
              }
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeTab === "leaderboard" && (
            <LeaderboardPanel
              leaderboard={leaderboard}
              roundNumber={match?.roundNumber}
              lastScoredInfo={lastScoredInfo}
            />
          )}

          {activeTab === "chat" && (
            <ChatPanel
              matchId="demo"
              user={user}
              messages={chatMessages}
              onMessagePosted={appendChatMessage}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeTab === "ask" && <AskPanel matchId="demo" />}
        </div>
      </main>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        user={user}
        onAuthenticated={(authedUser) => setUser(authedUser)}
        onLogout={handleLogout}
      />
    </div>
  );
}
