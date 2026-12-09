import { WorkerEntrypoint } from "cloudflare:workers";
import { Hono } from "hono";
import type { AllocatedId } from "@url-shortener/shared";
import { IdAllocator } from "./id-allocator.js";

export { IdAllocator };

export interface IdGeneratorEnv {
  ID_ALLOCATOR: DurableObjectNamespace<IdAllocator>;
}

const GLOBAL_ALLOCATOR_NAME = "global-url-id-allocator";

const app = new Hono<{ Bindings: IdGeneratorEnv }>();

app.get("/health", (c) => {
  return c.json({
    success: true,
    data: {
      status: "ok",
      service: "id-generator",
      timestamp: new Date().toISOString(),
    },
  });
});

app.post("/internal/ids/next", async (c) => {
  const stub = c.env.ID_ALLOCATOR.get(c.env.ID_ALLOCATOR.idFromName(GLOBAL_ALLOCATOR_NAME));
  const allocated = await stub.nextId();
  return c.json({ success: true, data: allocated }, 201);
});

export default class IdGeneratorService extends WorkerEntrypoint<IdGeneratorEnv> {
  override async fetch(request: Request): Promise<Response> {
    return app.fetch(request, this.env, this.ctx);
  }

  async allocateId(): Promise<AllocatedId> {
    const stub = this.env.ID_ALLOCATOR.get(this.env.ID_ALLOCATOR.idFromName(GLOBAL_ALLOCATOR_NAME));
    return stub.nextId();
  }

  async allocateBatch(count: number): Promise<AllocatedId[]> {
    const stub = this.env.ID_ALLOCATOR.get(this.env.ID_ALLOCATOR.idFromName(GLOBAL_ALLOCATOR_NAME));
    return stub.nextBatch(count);
  }
}
