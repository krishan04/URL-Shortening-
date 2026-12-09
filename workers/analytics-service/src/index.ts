import { WorkerEntrypoint } from "cloudflare:workers";
import { createD1ShortUrlRepository, type ClickEventMessage } from "@url-shortener/shared";
import { createAnalyticsApp, filterValidClickEvents } from "./app.js";

export interface AnalyticsServiceEnv {
  DB: D1Database;
  INTERNAL_GATEWAY_SECRET?: string;
}

export default class AnalyticsService extends WorkerEntrypoint<AnalyticsServiceEnv> {
  override async fetch(request: Request): Promise<Response> {
    const app = createAnalyticsApp({
      repository: createD1ShortUrlRepository(this.env.DB),
      internalGatewaySecret: this.env.INTERNAL_GATEWAY_SECRET ?? "",
    });
    return app.fetch(request, this.env, this.ctx);
  }

  async recordClick(event: ClickEventMessage): Promise<void> {
    await this.recordClickBatch([event]);
  }

  async recordClickBatch(events: ClickEventMessage[]): Promise<void> {
    const valid = filterValidClickEvents(events);
    if (valid.length === 0) {
      return;
    }
    const repo = createD1ShortUrlRepository(this.env.DB);
    await repo.insertClickBatch(valid);
  }

  async queue(batch: MessageBatch<ClickEventMessage>): Promise<void> {
    const raw = batch.messages.map((message) => message.body);
    const valid = filterValidClickEvents(raw);
    if (valid.length > 0) {
      const repo = createD1ShortUrlRepository(this.env.DB);
      await repo.insertClickBatch(valid);
    }
    for (const message of batch.messages) {
      message.ack();
    }
  }
}
