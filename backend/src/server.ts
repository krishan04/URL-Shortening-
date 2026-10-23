import { createServer } from "node:http";
import { createApp } from "./app.js";
import { loadEnvironment } from "./config/env.js";

async function main(): Promise<void> {
  const env = loadEnvironment();
  const app = createApp();
  const server = createServer(app);

  server.listen(env.PORT, () => {
    console.info(`Backend listening on port ${env.PORT}`);
  });

  let shuttingDown = false;

  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    console.info(`Received ${signal}; shutting down`);

    server.close((error) => {
      if (error) {
        console.error("HTTP server shutdown failed");
        process.exitCode = 1;
      }

      process.exit();
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("Backend startup failed. Check environment configuration:", error);
  process.exitCode = 1;
});
