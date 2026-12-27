import cors from "cors";
import express from "express";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/errorHandler.js";
import askRoutes from "./routes/ask.routes.js";
import authRoutes from "./routes/auth.routes.js";
import chatRoutes from "./routes/chat.routes.js";
import healthRoutes from "./routes/health.routes.js";
import matchRoutes from "./routes/match.routes.js";
import predictionRoutes from "./routes/prediction.routes.js";

function isOriginAllowed(origin) {
  if (!origin) return true;
  const rawOrigins = env.CORS_ORIGINS || env.CLIENT_ORIGIN || "http://localhost:5173";
  const allowedOrigins = rawOrigins
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (allowedOrigins.includes("*")) return true;
  return allowedOrigins.includes(origin.replace(/\/+$/, ""));
}

const app = express();
app.set("trust proxy", 1);

app.use(
  cors({
    origin(requestOrigin, callback) {
      callback(null, isOriginAllowed(requestOrigin));
    },
    credentials: true,
  })
);
app.use(express.json());

app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/matches", matchRoutes);
app.use("/api/matches", predictionRoutes);
app.use("/api/matches", chatRoutes);
app.use("/api/matches", askRoutes);

// Express 5 404 handler (no legacy app.all("*"))
app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use(errorHandler);

export default app;
