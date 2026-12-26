import { z } from "zod";

export const postChatSchema = z.object({
  text: z
    .string({ required_error: "text is required" })
    .trim()
    .min(1, "Message cannot be empty")
    .max(500, "Message must be 500 characters or fewer"),
});

export const chatQuerySchema = z.object({
  limit: z
    .string()
    .trim()
    .regex(/^\d+$/, "limit must be a positive integer")
    .transform((val) => Number(val))
    .refine((num) => Number.isInteger(num) && num >= 1 && num <= 100, {
      message: "limit must be between 1 and 100",
    })
    .optional()
    .default("50")
    .transform((val) => (typeof val === "number" ? val : Number(val))),
});
