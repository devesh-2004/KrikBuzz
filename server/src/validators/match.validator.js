import { z } from "zod";

export const sinceQuerySchema = z.object({
  since: z
    .string()
    .trim()
    .regex(/^\d+$/, "since must be a non-negative integer")
    .transform((val) => Number(val))
    .refine((num) => Number.isSafeInteger(num) && num >= 0, {
      message: "since must be a non-negative integer",
    })
    .optional()
    .default("0")
    .transform((val) => (typeof val === "number" ? val : Number(val))),
});

export const simulateBallSchema = z
  .object({
    runsOffBat: z.number().int().min(0).max(6).optional(),
    extraType: z
      .enum(["none", "wide", "no_ball", "bye", "leg_bye"])
      .optional(),
    extraRuns: z.number().int().min(0).max(6).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.string().trim().min(1).max(40).nullable().optional(),
    batter: z.string().trim().min(1).max(80).optional(),
    bowler: z.string().trim().min(1).max(80).optional(),
  })
  .default({});
