import http from "node:http";
import app from "./app.js";
import { connectDB, disconnectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { warnIfLlmUnconfigured } from "./services/llm.service.js";
import { startSimulator, stopSimulator } from "./services/simulator.service.js";
import { closeWsHub, initWsHub } from "./ws/hub.js";

const server = http.createServer(app);
initWsHub(server);

let shuttingDown = false;

async function startServer() {
  try {
    await connectDB();
    console.log("[db] Connected to MongoDB");

    server.on("error", (err) => {
      if (err?.code === "EADDRINUSE") {
        console.error(
          `[server] Port ${env.PORT} is already in use. Update PORT in server/.env (on macOS, AirPlay Receiver uses 5000).`
        );
      } else {
        console.error("[server] HTTP server error:", err);
      }
      process.exit(1);
    });

    server.listen(env.PORT, () => {
      console.log(`[server] Listening on http://localhost:${env.PORT}`);
      warnIfLlmUnconfigured();
      if (env.ENABLE_SIMULATOR) {
        startSimulator();
      } else {
        console.log("[simulator] Disabled via ENABLE_SIMULATOR=false");
      }
    });
  } catch (err) {
    console.error("[server] Startup failed:", err);
    process.exit(1);
  }
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`[server] Received ${signal}, shutting down gracefully...`);
  try {
    await stopSimulator();
    await closeWsHub();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
    await disconnectDB();
    process.exit(0);
  } catch (err) {
    console.error("[server] Error during shutdown:", err);
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

startServer();
