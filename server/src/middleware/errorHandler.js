import { env } from "../config/env.js";

/**
 * Centralized Express 5 JSON error handler.
 */
export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON payload" });
  }

  if (err?.code === 11000) {
    return res.status(409).json({ error: "Resource already exists" });
  }

  if (err?.name === "ValidationError") {
    const details = Object.values(err.errors || {}).map((e) => ({
      path: e.path || "field",
      message: e.message,
    }));
    return res.status(400).json({ error: "Validation failed", details });
  }

  if (err?.name === "CastError") {
    return res.status(400).json({ error: "Invalid identifier" });
  }

  if (
    err?.name === "JsonWebTokenError" ||
    err?.name === "TokenExpiredError"
  ) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  const statusCode =
    Number.isInteger(err?.statusCode) && err.statusCode >= 400
      ? err.statusCode
      : Number.isInteger(err?.status) && err.status >= 400
      ? err.status
      : 500;

  if (statusCode >= 500 && env.NODE_ENV !== "test") {
    console.error("[errorHandler]", err);
  }

  return res.status(statusCode).json({
    error: statusCode >= 500 ? "Internal server error" : err.message,
    ...(statusCode < 500 && typeof err?.errorCode === "string"
      ? { code: err.errorCode }
      : {}),
  });
}
