import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const isCloudflareWorker =
  typeof navigator !== "undefined" &&
  navigator.userAgent === "Cloudflare-Workers";

if (!isCloudflareWorker && typeof import.meta?.url === "string") {
  const envPath = fileURLToPath(new URL("../../.env", import.meta.url));
  dotenv.config({ path: envPath });
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5001),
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
  CORS_ORIGINS: z.string().trim().optional().default(""),
  REDIS_URL: z.string().trim().optional().default(""),
  INSTANCE_ID: z.string().trim().optional().default(""),
  ENABLE_SIMULATOR: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(["true", "false"]))
    .default("true")
    .transform((val) => val === "true"),
  SIM_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(2500),
  SIM_BREAK_MS: z.coerce.number().int().min(0).max(60000).default(5000),
  GEMINI_API_KEY: z.string().trim().optional().default(""),
  GEMINI_MODEL: z.string().trim().min(1).default("gemini-2.5-flash"),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(200).max(30000).default(3000),
});

const WORKER_DEFAULTS = {
  NODE_ENV: "production",
  PORT: 5001,
  MONGODB_URI: "",
  JWT_SECRET: "",
  JWT_EXPIRES_IN: "7d",
  CLIENT_ORIGIN: "http://localhost:5173",
  CORS_ORIGINS: "",
  REDIS_URL: "",
  INSTANCE_ID: "",
  ENABLE_SIMULATOR: true,
  SIM_INTERVAL_MS: 2500,
  SIM_BREAK_MS: 5000,
  GEMINI_API_KEY: "",
  GEMINI_MODEL: "gemini-2.5-flash",
  LLM_TIMEOUT_MS: 3000,
};

const initialInput = typeof process !== "undefined" ? process.env : {};
const parsed = envSchema.safeParse(initialInput);

if (!parsed.success && !isCloudflareWorker) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid server environment configuration: ${details}`);
}

export const env = parsed.success ? { ...parsed.data } : { ...WORKER_DEFAULTS };

/**
 * Hydrate and validate runtime env bindings when running inside Cloudflare Workers.
 */
export function syncWorkerEnv(workerEnv = {}) {
  const procEnv = typeof process !== "undefined" && process.env ? process.env : {};
  const merged = { ...procEnv };

  for (const [key, val] of Object.entries(workerEnv || {})) {
    if (typeof val === "string") {
      merged[key] = val;
      procEnv[key] = val;
    }
  }

  const nextParsed = envSchema.safeParse(merged);
  if (!nextParsed.success) {
    const details = nextParsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid Cloudflare Worker environment configuration: ${details}`);
  }

  Object.assign(env, nextParsed.data);
  return env;
}
