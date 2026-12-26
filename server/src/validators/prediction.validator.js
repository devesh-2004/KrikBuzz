import { z } from "zod";
import { BUCKETS } from "../utils/predictions.js";

export const createPredictionSchema = z.object({
  innings: z
    .number({ required_error: "innings is required" })
    .int("innings must be an integer")
    .refine((val) => val === 1 || val === 2, {
      message: "innings must be 1 or 2",
    }),
  over: z
    .number({ required_error: "over is required" })
    .int("over must be an integer")
    .min(1, "over must be at least 1"),
  bucket: z.enum([...BUCKETS], {
    errorMap: () => ({
      message: 'bucket must be "0-5", "6-10", or "11+"',
    }),
  }),
});

export const leaderboardQuerySchema = z.object({
  scope: z.enum(["round", "all"]).optional().default("round"),
});
