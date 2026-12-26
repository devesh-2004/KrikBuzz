import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import { buildMatchSnapshot, formatOvers } from "../utils/cricket.js";
import { getBucketForRuns } from "../utils/predictions.js";
import { getLeaderboard } from "./prediction.service.js";

export const UNSUPPORTED_TOPICS = [
  "Ball speed (km/h or mph)",
  "Spin degrees, swing movement, or RPM",
  "Weather forecast, rain, humidity, temperature, or pitch/dew report",
  "Stadium details, crowd size, or attendance",
  "Umpire/match referee names or DRS / Hawk-Eye / wagon-wheel tracking",
  "Player injuries, biographies, ages, or historical career / past-match stats",
  "Betting odds or probabilistic future win predictions",
];

function computeInningsStats(inningsBalls, activeCrease = null) {
  const batterMap = new Map();
  const bowlerMap = new Map();

  function ensureBatter(name) {
    if (!batterMap.has(name)) {
      batterMap.set(name, {
        name,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        wicketType: null,
      });
    }
    return batterMap.get(name);
  }

  function ensureBowler(name) {
    if (!bowlerMap.has(name)) {
      bowlerMap.set(name, {
        name,
        legalBalls: 0,
        overs: "0.0",
        runsConceded: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noBalls: 0,
      });
    }
    return bowlerMap.get(name);
  }

  for (const ball of inningsBalls) {
    const batter = ensureBatter(ball.batter);
    const runsOffBat = Number(ball.runsOffBat || 0);
    const extraType = ball.extraType || "none";
    const extraRuns = Number(ball.extraRuns || 0);

    batter.runs += runsOffBat;
    if (extraType !== "wide") {
      batter.ballsFaced += 1;
    }
    if (runsOffBat === 4) {
      batter.fours += 1;
    } else if (runsOffBat === 6) {
      batter.sixes += 1;
    }
    if (ball.isWicket) {
      batter.out = true;
      batter.wicketType = ball.wicketType || "wicket";
    }

    const bowler = ensureBowler(ball.bowler);
    if (ball.isLegal) {
      bowler.legalBalls += 1;
    }
    const bowlerConceded =
      runsOffBat +
      (extraType === "wide" || extraType === "no_ball" ? extraRuns : 0);
    bowler.runsConceded += bowlerConceded;
    if (ball.isWicket) {
      bowler.wickets += 1;
    }
    if (extraType === "wide") {
      bowler.wides += extraRuns;
    } else if (extraType === "no_ball") {
      bowler.noBalls += extraRuns;
    }
  }

  if (activeCrease) {
    if (activeCrease.striker) ensureBatter(activeCrease.striker);
    if (activeCrease.nonStriker) ensureBatter(activeCrease.nonStriker);
    if (activeCrease.currentBowler) ensureBowler(activeCrease.currentBowler);
  }

  const batters = [...batterMap.values()]
    .map((b) => ({
      ...b,
      strikeRate:
        b.ballsFaced === 0
          ? 0
          : Number(((b.runs * 100) / b.ballsFaced).toFixed(2)),
    }))
    .sort(
      (a, b) =>
        b.runs - a.runs ||
        a.ballsFaced - b.ballsFaced ||
        a.name.localeCompare(b.name)
    );

  const bowlers = [...bowlerMap.values()]
    .map((bw) => ({
      ...bw,
      overs: formatOvers(bw.legalBalls),
      economy:
        bw.legalBalls === 0
          ? 0
          : Number(((bw.runsConceded * 6) / bw.legalBalls).toFixed(2)),
    }))
    .sort(
      (a, b) =>
        b.wickets - a.wickets ||
        a.runsConceded - b.runsConceded ||
        a.legalBalls - b.legalBalls ||
        a.name.localeCompare(b.name)
    );

  return { batters, bowlers };
}

function buildFallOfWickets(balls) {
  const fow = [];
  const stateByInnings = new Map();

  for (const ball of balls) {
    if (!stateByInnings.has(ball.innings)) {
      stateByInnings.set(ball.innings, { runs: 0, wickets: 0, legalBalls: 0 });
    }
    const st = stateByInnings.get(ball.innings);
    st.runs += Number(ball.totalRuns || 0);
    if (ball.isLegal) {
      st.legalBalls += 1;
    }
    if (ball.isWicket) {
      st.wickets += 1;
      fow.push({
        innings: ball.innings,
        wicketNumber: st.wickets,
        scoreAtFall: `${st.runs}/${st.wickets}`,
        overs: formatOvers(st.legalBalls),
        batter: ball.batter,
        bowler: ball.bowler,
        wicketType: ball.wicketType || "wicket",
      });
    }
  }

  return fow;
}

function buildOverSummaries(balls) {
  const map = new Map();
  for (const ball of balls) {
    const key = `${ball.innings}:${ball.overNumber}`;
    if (!map.has(key)) {
      map.set(key, {
        innings: ball.innings,
        overNumber: ball.overNumber,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
      });
    }
    const entry = map.get(key);
    entry.runs += Number(ball.totalRuns || 0);
    if (ball.isWicket) entry.wickets += 1;
    if (ball.isLegal) entry.legalBalls += 1;
  }

  return [...map.values()]
    .sort((a, b) => a.innings - b.innings || a.overNumber - b.overNumber)
    .map((ov) => ({
      ...ov,
      bucket: getBucketForRuns(ov.runs),
    }));
}

/**
 * Pure deterministic builder converting Match + round-scoped Balls + Leaderboard into a grounded fact sheet.
 */
export function buildFactSheetFromDocs({
  match,
  balls = [],
  predictionLeaders = [],
}) {
  const snapshot = buildMatchSnapshot(match);
  const sortedBalls = [...balls].sort((a, b) => a.seq - b.seq);

  const innings1Balls = sortedBalls.filter((b) => b.innings === 1);
  const innings2Balls = sortedBalls.filter((b) => b.innings === 2);

  const innings1Stats = computeInningsStats(
    innings1Balls,
    snapshot.innings === 1 ? snapshot.currentState : null
  );
  const innings2Stats = computeInningsStats(
    innings2Balls,
    snapshot.innings === 2 ? snapshot.currentState : null
  );

  const currentStats =
    snapshot.innings === 1 ? innings1Stats : innings2Stats;

  const allBatters = [...innings1Stats.batters, ...innings2Stats.batters].sort(
    (a, b) =>
      b.runs - a.runs ||
      a.ballsFaced - b.ballsFaced ||
      a.name.localeCompare(b.name)
  );
  const allBowlers = [...innings1Stats.bowlers, ...innings2Stats.bowlers].sort(
    (a, b) =>
      b.wickets - a.wickets ||
      a.runsConceded - b.runsConceded ||
      a.legalBalls - b.legalBalls ||
      a.name.localeCompare(b.name)
  );

  const recentBalls = sortedBalls.slice(-6).map((b) => ({
    seq: b.seq,
    innings: b.innings,
    overNumber: b.overNumber,
    ballInOver: b.ballInOver,
    batter: b.batter,
    bowler: b.bowler,
    totalRuns: b.totalRuns,
    extraType: b.extraType,
    isWicket: b.isWicket,
    wicketType: b.wicketType ?? null,
  }));

  return {
    match: {
      matchId: snapshot.matchId,
      title: snapshot.title,
      teamA: snapshot.teamA,
      teamB: snapshot.teamB,
      status: snapshot.status,
      roundNumber: snapshot.roundNumber,
      innings: snapshot.innings,
      oversPerInnings: snapshot.oversPerInnings,
      target: snapshot.target,
      battingTeam: snapshot.battingTeam,
      bowlingTeam: snapshot.bowlingTeam,
      lastSeq: snapshot.lastSeq,
      currentState: snapshot.currentState,
    },
    scoreSummary: {
      runs: snapshot.score.runs,
      wickets: snapshot.score.wickets,
      legalBalls: snapshot.score.legalBalls,
      overs: snapshot.overs,
      runRate: snapshot.runRate,
      extras: {
        total: snapshot.score.extras,
        wides: snapshot.score.wides,
        noBalls: snapshot.score.noBalls,
        byes: snapshot.score.byes,
        legByes: snapshot.score.legByes,
      },
      innings1Summary: snapshot.innings1Summary,
    },
    inningsBreakdown: {
      1: innings1Stats,
      2: innings2Stats,
    },
    topScorer: currentStats.batters[0] || null,
    overallTopScorer: allBatters[0] || null,
    topBowler: currentStats.bowlers[0] || null,
    overallTopBowler: allBowlers[0] || null,
    fallOfWickets: buildFallOfWickets(sortedBalls),
    overSummaries: buildOverSummaries(sortedBalls),
    recentBalls,
    predictionLeaders: predictionLeaders.slice(0, 5).map((row) => ({
      rank: row.rank,
      name: row.name,
      points: row.points,
      exactHits: row.exactHits,
      adjacentHits: row.adjacentHits,
    })),
    unsupportedTopics: UNSUPPORTED_TOPICS,
  };
}

/**
 * Load Match + round-scoped Balls + round Leaderboard from MongoDB and build fact sheet.
 */
export async function buildMatchFactSheet(matchId) {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    const err = new Error("Match not found");
    err.statusCode = 404;
    throw err;
  }

  const [balls, lbResult] = await Promise.all([
    Ball.find({ matchId, roundNumber: match.roundNumber })
      .sort({ seq: 1 })
      .lean(),
    getLeaderboard(matchId, { scope: "round" }),
  ]);

  return buildFactSheetFromDocs({
    match,
    balls,
    predictionLeaders: lbResult.leaderboard,
  });
}
