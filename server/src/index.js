import http from "node:http";
import app from "./app.js";
import { connectDB, disconnectDB } from "./config/db.js";
import { env } from "./config/env.js";

const server = http.createServer(app);
// Day 2 will attach: new WebSocketServer({ server, path: "/ws" })

async function startServer() {
  try {
    await connectDB();
    console.log("[db] Connected to MongoDB");

    server.listen(env.PORT, () => {
      console.log(`[server] Listening on http://localhost:${env.PORT}`);
    });
  } catch (err) {
    console.error("[server] Startup failed:", err);
    process.exit(1);
  }
}

async function shutdown(signal) {
  console.log(`[server] Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    try {
      await disconnectDB();
      process.exit(0);
    } catch (err) {
      console.error("[server] Error during shutdown:", err);
      process.exit(1);
    }
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

startServer();
