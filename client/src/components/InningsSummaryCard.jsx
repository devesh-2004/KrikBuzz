export default function InningsSummaryCard({ summaries = [] }) {
  if (!summaries || summaries.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="innings-summary-heading"
      className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-4 shadow-xl shadow-black/20 sm:p-5"
    >
      <h2
        id="innings-summary-heading"
        className="text-sm font-semibold uppercase tracking-wider text-emerald-300"
      >
        Innings Highlights
      </h2>

      <div className="mt-3 space-y-3">
        {summaries.map((sum) => (
          <div
            key={`${sum.roundNumber}-${sum.innings}`}
            className="rounded-xl border border-slate-800 bg-slate-950/75 p-3.5"
          >
            <p className="text-xs font-semibold text-slate-300">
              Innings {sum.innings} Summary
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-slate-200">
              {(sum.highlights || []).map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
