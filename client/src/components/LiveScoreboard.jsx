import { useEffect, useState } from "react";

const WS_BADGE_MAP = {
  live: {
    label: "Live",
    classes: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    dot: "bg-emerald-400",
  },
  reconnecting: {
    label: "Reconnecting",
    classes: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    dot: "bg-amber-400",
  },
  connecting: {
    label: "Connecting",
    classes: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    dot: "bg-amber-400",
  },
  offline: {
    label: "Offline",
    classes: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    dot: "bg-rose-400",
  },
};

function formatStatusLabel(status) {
  if (status === "innings_break") return "Innings Break";
  if (status === "completed") return "Completed";
  return "Live";
}

function getBubbleText(ball) {
  if (ball.isWicket) return "W";
  if (ball.extraType === "wide") return `${ball.totalRuns}w`;
  if (ball.extraType === "no_ball") return `${ball.totalRuns}nb`;
  if (ball.extraType === "bye") return `${ball.totalRuns}b`;
  if (ball.extraType === "leg_bye") return `${ball.totalRuns}lb`;
  return String(ball.totalRuns);
}

export default function LiveScoreboard({
  match,
  balls = [],
  wsStatus,
  lastSeq,
  loading,
  lastHighlight,
  liveAnnouncement,
  onRetry,
}) {
  const [pulseActive, setPulseActive] = useState(false);

  useEffect(() => {
    if (!lastHighlight?.seq) return;
    setPulseActive(true);
    const timer = setTimeout(() => setPulseActive(false), 1400);
    return () => clearTimeout(timer);
  }, [lastHighlight]);

  const wsBadge = WS_BADGE_MAP[wsStatus] || WS_BADGE_MAP.offline;

  if (loading && !match) {
    return (
      <section
        aria-label="Match scorecard loading"
        className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900/80 p-5 shadow-xl shadow-black/30"
      >
        <div className="h-5 w-48 rounded bg-slate-800" />
        <div className="mt-4 h-24 rounded-xl bg-slate-950/70" />
      </section>
    );
  }

  if (!match) {
    return (
      <section
        aria-labelledby="scoreboard-heading"
        className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 shadow-xl shadow-black/30"
      >
        <h2 id="scoreboard-heading" className="text-base font-semibold text-white">
          Live Match Centre
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Match details unavailable right now.
        </p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 min-h-[44px] rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Retry Connection
          </button>
        )}
      </section>
    );
  }

  const score = match.score || { runs: 0, wickets: 0, extras: 0, legalBalls: 0 };
  const state = match.currentState || {};
  const innings1 = match.innings1Summary || {};

  const currentOverNumber =
    score.legalBalls > 0 && score.legalBalls % 6 === 0
      ? Math.floor(score.legalBalls / 6)
      : Math.floor(score.legalBalls / 6) + 1;

  const currentOverBalls = [...balls]
    .filter(
      (b) => b.innings === match.innings && b.overNumber === currentOverNumber
    )
    .sort((a, b) => a.seq - b.seq);

  const highlightRing =
    pulseActive && lastHighlight?.kind === "wicket"
      ? "ring-2 ring-rose-500/70 border-rose-500/60"
      : pulseActive
        ? "ring-2 ring-emerald-400/70 border-emerald-400/60"
        : "border-slate-800";

  return (
    <section
      aria-labelledby="scoreboard-heading"
      className={`rounded-2xl border bg-slate-900/85 p-4 shadow-xl shadow-black/30 transition duration-300 sm:p-5 ${highlightRing}`}
    >
      <p className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </p>

      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-300">
              Round {match.roundNumber} · Inn {match.innings}
            </span>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                match.status === "live"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : match.status === "innings_break"
                    ? "bg-amber-500/20 text-amber-300"
                    : "bg-sky-500/20 text-sky-300"
              }`}
            >
              {formatStatusLabel(match.status)}
            </span>
          </div>
          <h2
            id="scoreboard-heading"
            className="mt-1.5 truncate text-base font-bold text-white sm:text-lg"
          >
            {match.teamA} vs {match.teamB}
          </h2>
          <p className="text-xs text-slate-400">
            {match.oversPerInnings} ov/innings · ball #{lastSeq}
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${wsBadge.classes}`}
        >
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${wsBadge.dot}`} />
          <span>{wsBadge.label}</span>
        </span>
      </div>

      <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/75 p-3.5 sm:p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              {match.battingTeam} Batting
            </p>
            <div className="mt-0.5 flex items-baseline gap-2.5">
              <span className="text-3xl font-extrabold tracking-tight text-white">
                {score.runs}/{score.wickets}
              </span>
              <span className="text-sm font-medium text-slate-300">
                ({match.overs} ov)
              </span>
            </div>
          </div>

          <div className="flex gap-4 text-right text-xs">
            <div>
              <p className="text-slate-400">CRR</p>
              <p className="font-semibold text-white">
                {Number(match.runRate || 0).toFixed(2)}
              </p>
            </div>
            <div>
              <p className="text-slate-400">Extras</p>
              <p className="font-semibold text-white">{score.extras ?? 0}</p>
            </div>
            {match.target !== null && match.target !== undefined && (
              <div>
                <p className="text-slate-400">Target</p>
                <p className="font-semibold text-amber-300">{match.target}</p>
              </div>
            )}
          </div>
        </div>

        {innings1.battingTeam && (
          <p className="mt-2 border-t border-slate-800/80 pt-2 text-xs text-slate-400">
            1st Inn:{" "}
            <span className="font-medium text-slate-200">{innings1.battingTeam}</span>{" "}
            {innings1.runs}/{innings1.wickets} ({innings1.overs || "0.0"} ov)
            {match.innings === 2 && match.target
              ? ` · Need ${Math.max(0, match.target - score.runs)} runs`
              : ""}
          </p>
        )}

        <div className="mt-2.5 grid grid-cols-1 gap-1.5 border-t border-slate-800/80 pt-2.5 text-xs text-slate-300 sm:grid-cols-3">
          <div className="truncate">
            <span className="text-slate-500">Striker: </span>
            <span className="font-medium text-white">{state.striker || "—"} *</span>
          </div>
          <div className="truncate">
            <span className="text-slate-500">Non-Striker: </span>
            <span className="font-medium text-slate-200">
              {state.nonStriker || "—"}
            </span>
          </div>
          <div className="truncate">
            <span className="text-slate-500">Bowler: </span>
            <span className="font-medium text-slate-200">
              {state.currentBowler || "—"}
            </span>
          </div>
        </div>

        {currentOverBalls.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-2.5">
            <span className="mr-1 text-[11px] text-slate-400">
              Ov {currentOverNumber}:
            </span>
            {currentOverBalls.map((b) => (
              <span
                key={b.seq}
                className={`inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1.5 text-[11px] font-bold ${
                  b.isWicket
                    ? "bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/40"
                    : b.runsOffBat === 4 || b.runsOffBat === 6
                      ? "bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/40"
                      : b.extraType === "wide" || b.extraType === "no_ball"
                        ? "bg-amber-500/25 text-amber-300 ring-1 ring-amber-500/40"
                        : "bg-slate-800 text-slate-200"
                }`}
              >
                {getBubbleText(b)}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
