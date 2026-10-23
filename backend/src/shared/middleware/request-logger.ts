import type { RequestHandler } from "express";

export const requestLogger: RequestHandler = (req, res, next): void => {
  const start = Date.now();

  res.on("finish", () => {
    console.info(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`);
  });

  next();
};
