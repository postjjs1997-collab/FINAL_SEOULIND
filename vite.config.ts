import { defineConfig, type ViteDevServer, type PreviewServer } from "vite";
import react from "@vitejs/plugin-react";
import { localConfig } from "./server/reportConfig";
import { reportHttp } from "./server/reportHttp";
import { localNotices } from "./server/localNotices";

async function localReports(server: ViteDevServer | PreviewServer) {
  const config = localConfig(process.env.SEOULIND_LOCAL_REPORT_DIR);
  const service = reportHttp(config);
  await service.init();
  await service.purge();
  const cleanup = setInterval(() => void service.purge().catch(() => {}), 3600000);
  cleanup.unref();
  server.httpServer?.once("close", () => {
    clearInterval(cleanup);
    service.close();
  });
  server.middlewares.use("/api/reports", (req, res) => void service.handle(req, res));
  const notices = localNotices(config.url, service.isAdmin);
  server.middlewares.use((req, res, next) => void notices(req, res, next));
}

export default defineConfig({
  plugins: [
    react(),
    { name: "local-reports", configureServer: localReports, configurePreviewServer: localReports },
  ],
  base: "/",
  publicDir: "public",
  server: {
    host: "127.0.0.1",
    port: 4173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4174,
  },
  build: {
    target: "es2022",
  },
});
