import { z } from "zod";

export const askQuestionSchema = z.object({
  question: z
    .string({ required_error: "question is required" })
    .trim()
    .min(2, "Question must be at least 2 characters")
    .max(300, "Question must be 300 characters or fewer"),
});
