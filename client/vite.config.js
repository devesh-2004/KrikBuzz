import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

function attachProxyErrorHandlers(proxy) {
  proxy.on("error", (err) => {
    if (err?.code === "ECONNRESET" || err?.code === "ECONNREFUSED") {
      return;
    }
    console.error("[vite-proxy] Error:", err?.message || err);
  });

  proxy.on("proxyReqWs", (_proxyReq, _req, socket) => {
    socket.on("error", (err) => {
      if (err?.code === "ECONNRESET" || err?.code === "EPIPE") {
        return;
      }
      console.error("[vite-ws-proxy] Socket error:", err?.message || err);
    });
  });

  proxy.on("open", (proxySocket) => {
    proxySocket.on("error", (err) => {
      if (err?.code === "ECONNRESET" || err?.code === "EPIPE") {
        return;
      }
      console.error("[vite-ws-proxy] Upstream socket error:", err?.message || err);
    });
  });
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:5001",
        changeOrigin: true,
        configure: attachProxyErrorHandlers,
      },
      "/ws": {
        target: "http://127.0.0.1:5001",
        ws: true,
        configure: attachProxyErrorHandlers,
      },
    },
  },
});
