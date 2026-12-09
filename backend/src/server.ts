import { createServer } from "node:http";
import { createApp } from "./app.js";
import { loadEnvironment } from "./config/env.js";
import { disconnectPrisma } from "./database/prisma-client.js";

async function main(): Promise<void> {
  const env = loadEnvironment();
  const app = createApp();
  const server = createServer(app);

  server.listen(env.PORT, () => {
    console.info(`Backend listening on port ${env.PORT}`);
  });

  let shuttingDown = false;
  const shutdownTimeoutMs = 10000;

  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    console.info(`Received ${signal}; shutting down`);

    const forceExitTimer = setTimeout(() => {
      process.exit(1);
    }, shutdownTimeoutMs);

    server.close((error) => {
      clearTimeout(forceExitTimer);
      if (error) {
        console.error("HTTP server shutdown failed");
        process.exitCode = 1;
      }

      disconnectPrisma()
        .catch(() => {
          process.exitCode = 1;
        })
        .finally(() => {
          process.exit();
        });
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch(() => {
  console.error("Backend startup failed. Check environment configuration");
  process.exitCode = 1;
});
