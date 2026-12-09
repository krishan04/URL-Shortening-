import { DurableObject } from "cloudflare:workers";
import type { AllocatedId } from "@url-shortener/shared";
import { IdAllocatorCore } from "./allocator-core.js";

export class IdAllocator extends DurableObject<Record<string, unknown>> {
  private readonly core: IdAllocatorCore;

  constructor(ctx: DurableObjectState, env: Record<string, unknown>) {
    super(ctx, env);
    this.core = new IdAllocatorCore(ctx.storage);
  }

  async nextId(): Promise<AllocatedId> {
    return this.core.nextId();
  }

  async nextBatch(count: number): Promise<AllocatedId[]> {
    return this.core.nextBatch(count);
  }
}
