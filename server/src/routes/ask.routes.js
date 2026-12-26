import { Router } from "express";
import { postMatchAsk } from "../controllers/ask.controller.js";
import { optionalAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { askQuestionSchema } from "../validators/ask.validator.js";

const router = Router();

router.post(
  "/:id/ask",
  optionalAuth,
  validate(askQuestionSchema),
  postMatchAsk
);

export default router;
