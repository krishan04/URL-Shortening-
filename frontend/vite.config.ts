import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const SHORT_CODE_PATH = /^\/([0-9A-Za-z](?:[0-9A-Za-z_-]{0,62}[0-9A-Za-z])?)$/;
const RESERVED_PATHS = new Set([
  "api",
  "health",
  "auth",
  "login",
  "register",
  "assets",
  "src",
  "favicon",
  "robots",
  "sitemap",
  "admin",
]);

function shortCodeRedirectProxy(targetOrigin: string): Plugin {
  return {
    name: "short-code-redirect-proxy",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if ((req.method !== "GET" && req.method !== "HEAD") || !req.url) {
          return next();
        }

        const parsedUrl = new URL(req.url, "http://localhost");
        const match = SHORT_CODE_PATH.exec(parsedUrl.pathname);
        if (!match || RESERVED_PATHS.has(match[1]!.toLowerCase())) {
          return next();
        }

        try {
          const forwardHeaders = new Headers();
          if (typeof req.headers.referer === "string") {
            forwardHeaders.set("referer", req.headers.referer);
          }
          if (typeof req.headers["user-agent"] === "string") {
            forwardHeaders.set("user-agent", req.headers["user-agent"]);
          }

          const upstream = await fetch(`${targetOrigin}${parsedUrl.pathname}${parsedUrl.search}`, {
            method: req.method,
            headers: forwardHeaders,
            redirect: "manual",
          });

          res.statusCode = upstream.status;
          upstream.headers.forEach((value, key) => {
            if (key.toLowerCase() !== "transfer-encoding") {
              res.setHeader(key, value);
            }
          });

          const body = Buffer.from(await upstream.arrayBuffer());
          res.end(body);
        } catch {
          next();
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    shortCodeRedirectProxy(process.env.VITE_API_BASE_URL || "http://localhost:8787"),
  ],
});
