import type { PrismaClient } from "@prisma/client";

interface ClickJob {
  shortUrlId: bigint;
}

export interface ClickTracker {
  enqueue: (shortUrlId: bigint) => void;
  stop: () => void;
}

/**
 * Bounded in-process click tracker. Never blocks the redirect response.
 * When queue is full, drops oldest events with safe logging.
 * Best-effort delivery; events may be lost on crash or overflow.
 */
export function createClickTracker(
  prisma: PrismaClient,
  options: { capacity?: number; concurrency?: number; logger?: Pick<Console, "warn" | "error"> } = {}
): ClickTracker {
  const capacity = options.capacity ?? 1000;
  const concurrency = options.concurrency ?? 4;
  const logger = options.logger ?? console;

  const queue: ClickJob[] = [];
  let running = 0;
  let stopped = false;

  const processNext = () => {
    if (stopped) return;
    while (running < concurrency && queue.length > 0) {
      const job = queue.shift();
      if (!job) break;
      running++;
      prisma.clickEvent
        .create({ data: { shortUrlId: job.shortUrlId } })
        .catch((err) => {
          logger.error("click_tracking_failed", {
            message: err instanceof Error ? err.message : "unknown",
          });
        })
        .finally(() => {
          running--;
          processNext();
        });
    }
  };

  return {
    enqueue(shortUrlId: bigint) {
      if (stopped) return;
      if (queue.length >= capacity) {
        // Drop oldest to make room
        queue.shift();
        logger.warn("click_queue_overflow_dropped_oldest");
      }
      queue.push({ shortUrlId });
      processNext();
    },
    stop() {
      stopped = true;
      queue.length = 0;
    },
  };
}
