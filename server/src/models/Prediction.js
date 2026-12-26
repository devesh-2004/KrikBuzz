import mongoose from "mongoose";

const predictionSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      trim: true,
    },
    roundNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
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
    bucket: {
      type: String,
      enum: ["0-5", "6-10", "11+"],
      required: true,
    },
    pointsAwarded: {
      type: Number,
      default: null,
    },
    scoredAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

predictionSchema.index(
  { matchId: 1, roundNumber: 1, userId: 1, innings: 1, overNumber: 1 },
  { unique: true }
);

export const Prediction = mongoose.model("Prediction", predictionSchema);
