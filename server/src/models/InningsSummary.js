import mongoose from "mongoose";

const inningsSummarySchema = new mongoose.Schema(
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
    innings: {
      type: Number,
      enum: [1, 2],
      required: true,
    },
    highlights: {
      type: [String],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

inningsSummarySchema.index(
  { matchId: 1, roundNumber: 1, innings: 1 },
  { unique: true }
);

export const InningsSummary = mongoose.model("InningsSummary", inningsSummarySchema);
