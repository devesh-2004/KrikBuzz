function getOutcomeChip(ball) {
  if (ball.isWicket) {
    return {
      text: "W",
      classes: "bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40",
    };
  }
  if (ball.extraType === "wide") {
    return {
      text: `${ball.totalRuns}wd`,
      classes: "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40",
    };
  }
  if (ball.extraType === "no_ball") {
    return {
      text: `${ball.totalRuns}nb`,
      classes: "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40",
    };
  }
  if (ball.extraType === "bye") {
    return {
      text: `${ball.totalRuns}b`,
      classes: "bg-slate-700/80 text-slate-200 ring-1 ring-slate-600",
    };
  }
  if (ball.extraType === "leg_bye") {
    return {
      text: `${ball.totalRuns}lb`,
      classes: "bg-slate-700/80 text-slate-200 ring-1 ring-slate-600",
    };
  }
  if (ball.runsOffBat === 4 || ball.runsOffBat === 6) {
    return {
      text: String(ball.runsOffBat),
      classes: "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40",
    };
  }
  return {
    text: String(ball.totalRuns),
    classes: "bg-slate-800 text-slate-200 ring-1 ring-slate-700",
  };
}

export default function BallFeed({ balls, loading }) {
  return (
    <section
      aria-labelledby="ball-feed-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 shadow-xl shadow-black/30 sm:p-6"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 id="ball-feed-heading" className="text-base font-semibold text-white">
            Live Ball-by-Ball Commentary
          </h2>
          <p className="text-xs text-slate-400">
            Instant score stream with async AI commentary patches
          </p>
        </div>
        <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
          {balls.length} balls
        </span>
      </div>

      {loading && balls.length === 0 ? (
        <div className="mt-4 space-y-2.5" aria-label="Loading deliveries">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-16 animate-pulse rounded-xl border border-slate-800/80 bg-slate-950/60"
            />
          ))}
        </div>
      ) : balls.length === 0 ? (
        <p className="mt-4 rounded-xl border border-slate-800/80 bg-slate-950/50 p-4 text-sm text-slate-400">
          Waiting for the next delivery in this round...
        </p>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {balls.map((ball) => {
            const chip = getOutcomeChip(ball);
            return (
              <li
                key={ball.seq}
                className="rounded-xl border border-slate-800/80 bg-slate-950/65 p-3.5 text-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`flex h-8 min-w-9 shrink-0 items-center justify-center rounded-lg px-2 text-xs font-bold ${chip.classes}`}
                    >
                      {chip.text}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-100">
                        {ball.bowler} to {ball.batter}
                      </p>
                      <p className="text-xs text-slate-400">
                        Inn {ball.innings} · Ov {ball.overNumber}.{ball.ballInOver}
                        {ball.isWicket && ball.wicketType
                          ? ` · OUT (${ball.wicketType})`
                          : ""}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-xs text-slate-500">
                    #{ball.seq}
                  </span>
                </div>

                {ball.commentary ? (
                  <p className="mt-2 border-t border-slate-800/70 pt-2 text-xs leading-relaxed text-slate-200">
                    {ball.commentary}
                  </p>
                ) : (
                  <div
                    aria-label="Generating commentary"
                    className="mt-2 h-4 w-3/4 animate-pulse rounded bg-slate-800/80"
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
