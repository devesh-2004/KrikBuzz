import mongoose from "mongoose";

const playerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    role: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { _id: false }
);

const scoreSchema = new mongoose.Schema(
  {
    runs: { type: Number, default: 0, min: 0 },
    wickets: { type: Number, default: 0, min: 0 },
    legalBalls: { type: Number, default: 0, min: 0 },
    extras: { type: Number, default: 0, min: 0 },
    wides: { type: Number, default: 0, min: 0 },
    noBalls: { type: Number, default: 0, min: 0 },
    byes: { type: Number, default: 0, min: 0 },
    legByes: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const innings1SummarySchema = new mongoose.Schema(
  {
    battingTeam: { type: String, default: null },
    runs: { type: Number, default: 0, min: 0 },
    wickets: { type: Number, default: 0, min: 0 },
    legalBalls: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const matchSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    teamA: {
      type: String,
      required: true,
      trim: true,
    },
    teamB: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ["live", "innings_break", "completed"],
      default: "live",
    },
    oversPerInnings: {
      type: Number,
      default: 5,
      min: 1,
    },
    roundNumber: {
      type: Number,
      default: 1,
      min: 1,
    },
    innings: {
      type: Number,
      enum: [1, 2],
      default: 1,
    },
    lastSeq: {
      type: Number,
      default: 0,
      min: 0,
    },
    score: {
      type: scoreSchema,
      default: () => ({}),
    },
    innings1Summary: {
      type: innings1SummarySchema,
      default: () => ({}),
    },
    rosterA: {
      type: [playerSchema],
      default: [],
    },
    rosterB: {
      type: [playerSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

export const Match = mongoose.model("Match", matchSchema);
