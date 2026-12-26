import { Router } from "express";
import { getMatchChat, postMatchChat } from "../controllers/chat.controller.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { chatQuerySchema, postChatSchema } from "../validators/chat.validator.js";

const router = Router();

router.get("/:id/chat", validate({ query: chatQuerySchema }), getMatchChat);
router.post(
  "/:id/chat",
  requireAuth,
  validate(postChatSchema),
  postMatchChat
);

export default router;
