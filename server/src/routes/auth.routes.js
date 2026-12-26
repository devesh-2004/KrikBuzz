import { Router } from "express";
import {
  adminCheck,
  login,
  me,
  signup,
} from "../controllers/auth.controller.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { loginSchema, signupSchema } from "../validators/auth.validator.js";

const router = Router();

router.post("/signup", validate(signupSchema), signup);
router.post("/login", validate(loginSchema), login);
router.get("/me", requireAuth, me);

// Temporary Day 1 diagnostic route to verify admin-only RBAC enforcement
router.get("/admin-check", requireAuth, requireRole("admin"), adminCheck);

export default router;
