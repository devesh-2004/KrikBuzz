import bcrypt from "bcryptjs";
import { connectDB, disconnectDB } from "../config/db.js";
import { env } from "../config/env.js";
import { Match } from "../models/Match.js";
import { User } from "../models/User.js";

const BCRYPT_ROUNDS = 10;

const DEMO_MATCH = {
  matchId: "demo",
  title: "India vs Australia — Live Demo",
  teamA: "India",
  teamB: "Australia",
  status: "live",
  oversPerInnings: 5,
  roundNumber: 1,
  innings: 1,
  lastSeq: 0,
  score: {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
  },
  innings1Summary: {
    battingTeam: null,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
  },
  target: null,
  inningsBreakUntil: null,
  currentState: {
    striker: "R. Sharma",
    nonStriker: "Y. Jaiswal",
    currentBowler: "P. Cummins",
    nextBatterIndex: 2,
    dismissedBatters: [],
    bowlerIndex: 0,
  },
  rosterA: [
    { name: "R. Sharma", role: "batter" },
    { name: "Y. Jaiswal", role: "batter" },
    { name: "V. Kohli", role: "batter" },
    { name: "S. Yadav", role: "batter" },
    { name: "R. Pant", role: "batter" },
    { name: "H. Pandya", role: "batter" },
    { name: "R. Jadeja", role: "bowler" },
    { name: "K. Yadav", role: "bowler" },
    { name: "J. Bumrah", role: "bowler" },
    { name: "A. Singh", role: "bowler" },
  ],
  rosterB: [
    { name: "T. Head", role: "batter" },
    { name: "M. Marsh", role: "batter" },
    { name: "S. Smith", role: "batter" },
    { name: "G. Maxwell", role: "batter" },
    { name: "M. Stoinis", role: "batter" },
    { name: "J. Inglis", role: "batter" },
    { name: "P. Cummins", role: "bowler" },
    { name: "M. Starc", role: "bowler" },
    { name: "A. Zampa", role: "bowler" },
    { name: "J. Hazlewood", role: "bowler" },
  ],
};

function getAdminSeedConfig() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || "Match Admin";

  if (!email || !password || password.length < 6) {
    throw new Error(
      "ADMIN_EMAIL and ADMIN_PASSWORD (min 6 chars) must be set in server/.env before running seed. See server/.env.example."
    );
  }

  return { email, password, name };
}

async function seed() {
  const adminConfig = getAdminSeedConfig();

  await connectDB(env.MONGODB_URI);
  console.log("[seed] Connected to MongoDB");

  const passwordHash = await bcrypt.hash(adminConfig.password, BCRYPT_ROUNDS);

  const adminUser = await User.findOneAndUpdate(
    { email: adminConfig.email },
    {
      $set: {
        name: adminConfig.name,
        email: adminConfig.email,
        passwordHash,
        role: "admin",
      },
    },
    {
      upsert: true,
      returnDocument: "after",
      runValidators: true,
    }
  );

  const demoMatch = await Match.findOneAndUpdate(
    { matchId: DEMO_MATCH.matchId },
    { $setOnInsert: DEMO_MATCH },
    {
      upsert: true,
      returnDocument: "after",
      runValidators: true,
    }
  );

  console.log(
    `[seed] Admin ready: ${adminUser.email} (role=${adminUser.role}, id=${adminUser._id})`
  );
  console.log(
    `[seed] Match ready: ${demoMatch.matchId} (${demoMatch.title}, overs=${demoMatch.oversPerInnings})`
  );
}

try {
  await seed();
} catch (err) {
  console.error("[seed] Failed:", err.message || err);
  process.exitCode = 1;
} finally {
  await disconnectDB();
}
