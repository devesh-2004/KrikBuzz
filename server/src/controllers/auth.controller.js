import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { User } from "../models/User.js";

const BCRYPT_ROUNDS = 10;

function toUserDto(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

function signToken(user) {
  return jwt.sign(
    {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN }
  );
}

/**
 * POST /api/auth/signup
 * Always forces role: "fan" regardless of client payload.
 */
export async function signup(req, res) {
  const { name, email, password } = req.body;

  const existing = await User.exists({ email });
  if (existing) {
    return res
      .status(409)
      .json({ error: "An account with this email already exists" });
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const user = await User.create({
    name,
    email,
    passwordHash,
    role: "fan",
  });

  const token = signToken(user);
  return res.status(201).json({
    token,
    user: toUserDto(user),
  });
}

/**
 * POST /api/auth/login
 */
export async function login(req, res) {
  const { email, password } = req.body;

  const user = await User.findOne({ email }).select("+passwordHash");
  if (!user) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  const isValid = await bcrypt.compare(password, user.passwordHash);
  if (!isValid) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  const token = signToken(user);
  return res.status(200).json({
    token,
    user: toUserDto(user),
  });
}

/**
 * GET /api/auth/me
 */
export async function me(req, res) {
  const user = await User.findById(req.user.id);
  if (!user) {
    return res.status(401).json({ error: "User account no longer exists" });
  }

  return res.status(200).json({
    user: toUserDto(user),
  });
}

/**
 * GET /api/auth/admin-check
 * Temporary Day 1 RBAC diagnostic endpoint.
 */
export function adminCheck(req, res) {
  return res.status(200).json({
    ok: true,
    message: "Admin RBAC verified",
    user: req.user,
  });
}
