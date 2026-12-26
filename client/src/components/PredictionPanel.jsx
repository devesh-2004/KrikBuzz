import { useEffect, useState } from "react";
import { submitPrediction } from "../lib/api.js";

const BUCKETS = [
  { id: "0-5", label: "0–5 runs" },
  { id: "6-10", label: "6–10 runs" },
  { id: "11+", label: "11+ runs" },
];

export default function PredictionPanel({
  matchId = "demo",
  match,
  user,
  predictions,
  onPredictionCreated,
  onOpenAuth,
}) {
  const maxOvers = match?.oversPerInnings || 5;
  const legalBalls = match?.score?.legalBalls || 0;
  const currentInnings = match?.innings || 1;
  const currentOver = Math.min(maxOvers, Math.floor(legalBalls / 6) + 1);
  const nextOpenOver =
    legalBalls % 6 === 0 && match?.status === "live"
      ? currentOver
      : Math.min(maxOvers, Math.floor(legalBalls / 6) + 2);

  const [selectedInnings, setSelectedInnings] = useState(currentInnings);
  const [selectedOver, setSelectedOver] = useState(nextOpenOver);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    setSelectedInnings(currentInnings);
    setSelectedOver(nextOpenOver);
  }, [currentInnings, nextOpenOver, match?.roundNumber]);

  const existingForSelection = predictions.find(
    (p) => p.innings === selectedInnings && p.over === selectedOver
  );

  const selectionLocked =
    !match ||
    match.status === "completed" ||
    selectedInnings < currentInnings ||
    (match.status === "innings_break" && selectedInnings === 1) ||
    (selectedInnings === currentInnings &&
      selectedOver <= currentOver &&
      legalBalls > (selectedOver - 1) * 6);

  async function handlePredict(bucket) {
    setError("");
    setFeedback("");
    setSubmitting(true);
    try {
      const data = await submitPrediction(matchId, {
        innings: selectedInnings,
        over: selectedOver,
        bucket,
      });
      onPredictionCreated?.(data.prediction);
      setFeedback(
        `Locked in "${bucket}" for Innings ${selectedInnings}, Over ${selectedOver}.`
      );
    } catch (err) {
      setError(err.message || "Could not submit prediction.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-labelledby="predictions-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 shadow-xl shadow-black/30 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="predictions-heading" className="text-base font-semibold text-white">
            Over Predictions
          </h2>
          <p className="text-xs text-slate-400">
            Inn {currentInnings} · Over {currentOver} · Next Open: Over{" "}
            {nextOpenOver} (10 pts exact, 3 pts close)
          </p>
        </div>

        <span
          className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
            selectionLocked
              ? "bg-amber-500/20 text-amber-300"
              : "bg-emerald-500/20 text-emerald-300"
          }`}
        >
          {selectionLocked ? "Locked" : "Open"}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor="pred-innings" className="text-xs text-slate-300">
          Innings
          <select
            id="pred-innings"
            value={selectedInnings}
            onChange={(e) => {
              setSelectedInnings(Number(e.target.value));
              setError("");
              setFeedback("");
            }}
            className="ml-2 min-h-[44px] rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus-visible:outline-2 focus-visible:outline-emerald-400"
          >
            <option value={1}>Innings 1</option>
            <option value={2}>Innings 2</option>
          </select>
        </label>

        <label htmlFor="pred-over" className="text-xs text-slate-300">
          Over
          <select
            id="pred-over"
            value={selectedOver}
            onChange={(e) => {
              setSelectedOver(Number(e.target.value));
              setError("");
              setFeedback("");
            }}
            className="ml-2 min-h-[44px] rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus-visible:outline-2 focus-visible:outline-emerald-400"
          >
            {Array.from({ length: maxOvers }, (_, i) => i + 1).map((ov) => (
              <option key={ov} value={ov}>
                Over {ov}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2.5">
        {BUCKETS.map((b) => {
          const isChosen = existingForSelection?.bucket === b.id;
          const disabled =
            !user || submitting || selectionLocked || Boolean(existingForSelection);
          return (
            <button
              key={b.id}
              type="button"
              disabled={disabled}
              onClick={() => handlePredict(b.id)}
              className={`min-h-[48px] rounded-xl border px-3 py-2.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                isChosen
                  ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                  : "border-slate-700 bg-slate-950 text-slate-100 hover:border-emerald-500/60 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              }`}
            >
              {b.label}
            </button>
          );
        })}
      </div>

      {!user && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs text-slate-300">
          <span>Sign in to lock over predictions.</span>
          {onOpenAuth && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="min-h-[44px] rounded-xl bg-emerald-500 px-3.5 py-2 font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Sign In
            </button>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className="mt-3 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-3.5 py-2.5 text-xs text-emerald-200"
        >
          {feedback}
        </div>
      )}

      <div className="mt-4 border-t border-slate-800/80 pt-3">
        <p className="mb-2 text-xs font-medium text-slate-300">
          Your Round {match?.roundNumber ?? 1} Predictions
        </p>
        {predictions.length === 0 ? (
          <p className="text-xs text-slate-400">
            No predictions submitted yet in this round.
          </p>
        ) : (
          <ul className="space-y-1.5 text-xs">
            {predictions.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between rounded-xl bg-slate-950/65 px-3 py-2 text-slate-300"
              >
                <span>
                  Inn {p.innings} · Ov {p.over} ·{" "}
                  <strong className="text-white">{p.bucket}</strong>
                </span>
                {p.scoredAt ? (
                  <span
                    className={`rounded-md px-2 py-0.5 font-semibold ${
                      p.pointsAwarded === 10
                        ? "bg-emerald-500/20 text-emerald-300"
                        : p.pointsAwarded === 3
                          ? "bg-amber-500/20 text-amber-300"
                          : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {p.pointsAwarded === 10
                      ? "10 pts Exact"
                      : p.pointsAwarded === 3
                        ? "3 pts Close"
                        : "0 pts"}
                  </span>
                ) : (
                  <span className="text-slate-500">Pending</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
