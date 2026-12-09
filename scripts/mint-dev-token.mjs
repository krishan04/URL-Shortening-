import { signBearerToken } from "../packages/shared/dist/index.js";

const sub = process.argv[2] || "local-dev-user";
const secret = process.argv[3] || process.env.AUTH_SECRET || "replace-with-a-long-random-secret";
const ttlSeconds = Number(process.argv[4] || 86400);

const token = await signBearerToken({ sub, expiresInSeconds: ttlSeconds }, secret);
console.log(token);
