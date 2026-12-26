export default function LeaderboardPanel({
  leaderboard,
  roundNumber,
  lastScoredInfo,
}) {
  return (
    <section
      aria-labelledby="leaderboard-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 shadow-xl shadow-black/30 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="leaderboard-heading" className="text-base font-semibold text-white">
            Prediction Leaderboard
          </h2>
          <p className="text-xs text-slate-400">
            Active Round {roundNumber ?? 1} standings
          </p>
        </div>
        {lastScoredInfo && (
          <span className="rounded-md bg-emerald-500/15 px-2.5 py-1 text-xs text-emerald-300">
            Inn {lastScoredInfo.innings} Ov {lastScoredInfo.over}:{" "}
            {lastScoredInfo.actualRuns} runs ({lastScoredInfo.actualBucket})
          </span>
        )}
      </div>

      {leaderboard.length === 0 ? (
        <p className="mt-4 rounded-xl border border-slate-800/80 bg-slate-950/50 p-4 text-sm text-slate-400">
          No scored predictions yet in this round.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-2 pr-3 font-medium">#</th>
                <th className="py-2 pr-3 font-medium">Fan</th>
                <th className="py-2 pr-3 text-right font-medium">Exact</th>
                <th className="py-2 pr-3 text-right font-medium">Adj</th>
                <th className="py-2 pr-3 text-right font-medium">Picks</th>
                <th className="py-2 text-right font-medium">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {leaderboard.map((row) => (
                <tr key={row.userId}>
                  <td className="py-2 pr-3 font-mono text-slate-400">
                    {row.rank}
                  </td>
                  <td className="py-2 pr-3 font-medium text-white">
                    {row.name}
                  </td>
                  <td className="py-2 pr-3 text-right">{row.exactHits}</td>
                  <td className="py-2 pr-3 text-right">{row.adjacentHits}</td>
                  <td className="py-2 pr-3 text-right">
                    {row.predictionsCount}
                  </td>
                  <td className="py-2 text-right font-bold text-emerald-300">
                    {row.points}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
