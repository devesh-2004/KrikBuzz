import { env } from "../config/env.js";
import { Match } from "../models/Match.js";
import { advanceDemoCycle, ingestBall } from "./ball.service.js";

const WICKET_TYPES = ["bowled", "caught", "lbw", "run_out", "stumped"];

const WEIGHTED_OUTCOMES = [
  { weight: 30, delivery: { runsOffBat: 0, extraType: "none", extraRuns: 0, isWicket: false } },
  { weight: 25, delivery: { runsOffBat: 1, extraType: "none", extraRuns: 0, isWicket: false } },
  { weight: 10, delivery: { runsOffBat: 2, extraType: "none", extraRuns: 0, isWicket: false } },
  { weight: 3, delivery: { runsOffBat: 3, extraType: "none", extraRuns: 0, isWicket: false } },
  { weight: 12, delivery: { runsOffBat: 4, extraType: "none", extraRuns: 0, isWicket: false } },
  { weight: 6, delivery: { runsOffBat: 6, extraType: "none", extraRuns: 0, isWicket: false } },
  { weight: 5, delivery: { runsOffBat: 0, extraType: "wide", extraRuns: 1, isWicket: false } },
  { weight: 2, delivery: { runsOffBat: 1, extraType: "no_ball", extraRuns: 1, isWicket: false } },
  { weight: 2, delivery: { runsOffBat: 0, extraType: "bye", extraRuns: 1, isWicket: false } },
  { weight: 1, delivery: { runsOffBat: 0, extraType: "leg_bye", extraRuns: 1, isWicket: false } },
  { weight: 4, delivery: { runsOffBat: 0, extraType: "none", extraRuns: 0, isWicket: true } },
];

const TOTAL_WEIGHT = WEIGHTED_OUTCOMES.reduce((sum, item) => sum + item.weight, 0);

/**
 * Generate a realistic weighted cricket delivery.
 */
export function generateWeightedDelivery() {
  let roll = Math.random() * TOTAL_WEIGHT;
  for (const entry of WEIGHTED_OUTCOMES) {
    roll -= entry.weight;
    if (roll <= 0) {
      const base = { ...entry.delivery };
      if (base.isWicket) {
        base.wicketType =
          WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)];
      }
      return base;
    }
  }
  return { runsOffBat: 0, extraType: "none", extraRuns: 0, isWicket: false };
}

let running = false;
let timer = null;
let inFlightTick = null;

export async function runSimulatorTick() {
  try {
    const match = await Match.findOne({ matchId: "demo" }).lean();
    if (!match) {
      return;
    }

    if (match.status === "innings_break" || match.status === "completed") {
      const breakUntilMs = match.inningsBreakUntil
        ? new Date(match.inningsBreakUntil).getTime()
        : 0;
      if (!breakUntilMs || Date.now() >= breakUntilMs) {
        await advanceDemoCycle("demo");
      }
      return;
    }

    await ingestBall("demo", generateWeightedDelivery(), { fromAdmin: false });
  } catch (err) {
    console.error("[simulator] Tick failed:", err.message || err);
  }
}

async function runTick() {
  if (!running) return;
  await runSimulatorTick();
}

function scheduleNextTick(delayMs = env.SIM_INTERVAL_MS) {
  if (!running) return;
  timer = setTimeout(async () => {
    timer = null;
    inFlightTick = runTick();
    try {
      await inFlightTick;
    } finally {
      inFlightTick = null;
      scheduleNextTick(env.SIM_INTERVAL_MS);
    }
  }, delayMs);
}

/**
 * Start the recursive setTimeout demo ball simulator loop.
 */
export function startSimulator() {
  if (running || !env.ENABLE_SIMULATOR) {
    return;
  }
  running = true;
  console.log(
    `[simulator] Started demo loop (interval=${env.SIM_INTERVAL_MS}ms, break=${env.SIM_BREAK_MS}ms)`
  );
  scheduleNextTick(env.SIM_INTERVAL_MS);
}

/**
 * Gracefully stop the simulator loop and wait for any active tick to finish.
 */
export async function stopSimulator() {
  running = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (inFlightTick) {
    try {
      await inFlightTick;
    } catch {
      // already logged inside runTick
    }
  }
}
