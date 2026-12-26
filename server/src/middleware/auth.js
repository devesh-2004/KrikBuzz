import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

/**
 * Require a valid Bearer JWT in the Authorization header.
 * Attaches req.user = { id, email, name, role } on success.
 */
export function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string") {
    return res.status(401).json({ error: "Authentication required" });
  }

  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0] !== "Bearer" || !parts[1]) {
    return res.status(401).json({ error: "Invalid authorization header format" });
  }

  const token = parts[1];

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (
      !decoded ||
      typeof decoded !== "object" ||
      typeof decoded.id !== "string" ||
      typeof decoded.email !== "string" ||
      typeof decoded.name !== "string" ||
      typeof decoded.role !== "string"
    ) {
      return res.status(401).json({ error: "Invalid token payload" });
    }

    req.user = {
      id: decoded.id,
      email: decoded.email,
      name: decoded.name,
      role: decoded.role,
    };
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

/**
 * Optional Bearer JWT parser.
 * Attaches req.user when a valid Bearer token is present; leaves req.user null otherwise.
 */
export function optionalAuth(req, _res, next) {
  req.user = null;
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string") {
    return next();
  }

  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0] !== "Bearer" || !parts[1]) {
    return next();
  }

  try {
    const decoded = jwt.verify(parts[1], env.JWT_SECRET);
    if (
      decoded &&
      typeof decoded === "object" &&
      typeof decoded.id === "string" &&
      typeof decoded.email === "string" &&
      typeof decoded.name === "string" &&
      typeof decoded.role === "string"
    ) {
      req.user = {
        id: decoded.id,
        email: decoded.email,
        name: decoded.name,
        role: decoded.role,
      };
    }
  } catch {
    // Ignore invalid/expired token on optional auth routes
  }

  return next();
}

/**
 * Restrict route access to one of the specified roles.
 * Must be placed after requireAuth.
 */
export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: "Forbidden: insufficient role" });
    }

    return next();
  };
}
