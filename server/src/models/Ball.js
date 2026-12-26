import mongoose from "mongoose";

const ballSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      index: true,
      trim: true,
    },
    roundNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    seq: {
      type: Number,
      required: true,
      min: 1,
    },
    innings: {
      type: Number,
      enum: [1, 2],
      required: true,
    },
    overNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    ballInOver: {
      type: Number,
      required: true,
      min: 1,
    },
    isLegal: {
      type: Boolean,
      required: true,
    },
    runsOffBat: {
      type: Number,
      default: 0,
      min: 0,
    },
    extraType: {
      type: String,
      enum: ["none", "wide", "no_ball", "bye", "leg_bye"],
      default: "none",
    },
    extraRuns: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalRuns: {
      type: Number,
      required: true,
      min: 0,
    },
    isWicket: {
      type: Boolean,
      default: false,
    },
    wicketType: {
      type: String,
      default: null,
    },
    batter: {
      type: String,
      required: true,
      trim: true,
    },
    bowler: {
      type: String,
      required: true,
      trim: true,
    },
    commentary: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, roundNumber: 1, innings: 1, overNumber: 1 });

export const Ball = mongoose.model("Ball", ballSchema);
