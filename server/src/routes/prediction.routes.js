import { Router } from "express";
import {
  getMatchLeaderboard,
  getMyPredictions,
  postPrediction,
} from "../controllers/prediction.controller.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  createPredictionSchema,
  leaderboardQuerySchema,
} from "../validators/prediction.validator.js";

const router = Router();

router.post(
  "/:id/predictions",
  requireAuth,
  validate(createPredictionSchema),
  postPrediction
);
router.get("/:id/predictions/me", requireAuth, getMyPredictions);
router.get(
  "/:id/leaderboard",
  validate({ query: leaderboardQuerySchema }),
  getMatchLeaderboard
);

export default router;
