import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const envPath = fileURLToPath(new URL("../../.env", import.meta.url));
dotenv.config({ path: envPath });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  MONGODB_URI: z
    .string({ required_error: "MONGODB_URI is required" })
    .trim()
    .min(1, "MONGODB_URI cannot be empty"),
  JWT_SECRET: z
    .string({ required_error: "JWT_SECRET is required" })
    .trim()
    .min(1, "JWT_SECRET cannot be empty"),
  JWT_EXPIRES_IN: z.string().trim().min(1).default("7d"),
  CLIENT_ORIGIN: z.string().trim().min(1).default("http://localhost:5173"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid server environment configuration: ${details}`);
}

export const env = parsed.data;
