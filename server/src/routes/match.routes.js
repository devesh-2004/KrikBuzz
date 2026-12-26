import { Router } from "express";
import {
  getMatchBalls,
  getMatchById,
  listMatches,
  listMatchSummaries,
  simulateMatchBall,
} from "../controllers/match.controller.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  sinceQuerySchema,
  simulateBallSchema,
} from "../validators/match.validator.js";

const router = Router();

router.get("/", listMatches);
router.get("/:id", getMatchById);
router.get("/:id/balls", validate({ query: sinceQuerySchema }), getMatchBalls);
router.get("/:id/summaries", listMatchSummaries);
router.post(
  "/:id/simulate",
  requireAuth,
  requireRole("admin"),
  validate(simulateBallSchema),
  simulateMatchBall
);

export default router;
