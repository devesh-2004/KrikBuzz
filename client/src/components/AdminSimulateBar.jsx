import { useState } from "react";
import { simulateMatchBall } from "../lib/api.js";

const QUICK_ACTIONS = [
  { label: "0", payload: { runsOffBat: 0, extraType: "none" } },
  { label: "1", payload: { runsOffBat: 1, extraType: "none" } },
  { label: "4", payload: { runsOffBat: 4, extraType: "none" } },
  { label: "6", payload: { runsOffBat: 6, extraType: "none" } },
  { label: "Wide", payload: { runsOffBat: 0, extraType: "wide", extraRuns: 1 } },
  { label: "No Ball", payload: { runsOffBat: 1, extraType: "no_ball", extraRuns: 1 } },
  { label: "Wicket", payload: { runsOffBat: 0, extraType: "none", isWicket: true, wicketType: "caught" } },
  { label: "Random", payload: {} },
];

export default function AdminSimulateBar({ matchId = "demo" }) {
  const [open, setOpen] = useState(false);
  const [busyLabel, setBusyLabel] = useState("");
  const [error, setError] = useState("");

  async function handleAction(action) {
    setBusyLabel(action.label);
    setError("");
    try {
      await simulateMatchBall(matchId, action.payload);
    } catch (err) {
      setError(err?.message || "Failed to simulate delivery.");
    } finally {
      setBusyLabel("");
    }
  }

  return (
    <section
      aria-label="Admin simulation controls"
      className="rounded-2xl border border-amber-500/30 bg-amber-950/20 px-4 py-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-amber-300">
          Admin Match Controls
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="admin-sim-panel"
          onClick={() => setOpen((prev) => !prev)}
          className="min-h-[44px] rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
        >
          {open ? "Hide Controls" : "Simulate Ball"}
        </button>
      </div>

      {open && (
        <div id="admin-sim-panel" className="mt-3 space-y-2">
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
            {QUICK_ACTIONS.map((action) => (
              <button
                key={action.label}
                type="button"
                disabled={Boolean(busyLabel)}
                onClick={() => handleAction(action)}
                className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-2 py-2 text-xs font-semibold text-white transition hover:border-amber-400/60 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 disabled:opacity-50"
              >
                {busyLabel === action.label ? "..." : action.label}
              </button>
            ))}
          </div>

          {error && (
            <p role="alert" className="text-xs text-rose-300">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
