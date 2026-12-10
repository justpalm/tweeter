// AI-assisted: see AI-ATTRIBUTION.md
import { BatchWriteCommand, DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { StatusDto } from "tweeter-shared";
import type { FeedDAO } from "../FeedDAO";
import type { StatusCursor } from "../StoryDAO";
import { DynamoStatusStore, statusItem } from "./DynamoStatusStore";
import { dynamoDocumentClient } from "./DynamoClient";
import { estimateDynamoItemBytes } from "./DynamoItemSize";

export class DynamoFeedDAO extends DynamoStatusStore implements FeedDAO {
  public constructor(tableName: string, client: DynamoDBDocumentClient = dynamoDocumentClient,
    private readonly writeUnitsPerSecond?: number) {
    super(tableName, client);
    if (writeUnitsPerSecond !== undefined &&
        (!Number.isFinite(writeUnitsPerSecond) || writeUnitsPerSecond <= 0 || writeUnitsPerSecond > 100)) {
      throw new Error("Feed write rate must be greater than zero and at most 100 WCUs per second per worker");
    }
  }

  public async addToFeeds(recipientAliases: readonly string[], status: StatusDto): Promise<void> {
    const aliases = [...new Set(recipientAliases)];
    // Each call is one queue job. Idle time cannot prepay the next job/replay.
    const startedAt = performance.now();
    let offeredUnits = 0;
    try {
      for (let offset = 0; offset < aliases.length; offset += 25) {
        let pending = aliases.slice(offset, offset + 25).map(alias => ({ PutRequest: { Item: statusItem(alias, status) } }));
        for (let attempt = 0; pending.length; attempt++) {
          if (this.writeUnitsPerSecond !== undefined) {
            // Charge every application send, including retry subsets and
            // ambiguous failures. SDK-owned retries are not visible here.
            offeredUnits += pending.reduce((sum, write) =>
              sum + Math.ceil(estimateDynamoItemBytes(write.PutRequest.Item) / 1024), 0);
          }
          const result = await this.client.send(new BatchWriteCommand({ RequestItems: { [this.tableName]: pending } }));
          const remaining = result.UnprocessedItems?.[this.tableName] ?? [];
          if (!remaining.length) break;
          if (attempt >= 6) throw new Error("internal-server-error: Feed delivery incomplete; some writes remain");
          // Retry only the unprocessed subset with bounded exponential backoff/jitter.
          pending = remaining as typeof pending;
          await new Promise(resolve => setTimeout(resolve, Math.min(100 * 2 ** attempt, 1600) + Math.random() * 100));
        }
      }
    } finally {
      if (this.writeUnitsPerSecond !== undefined && offeredUnits > 0) {
        // Finish the job's capacity interval before returning or rethrowing, so
        // the sequential handler cannot start its next record too early.
        // At rate 100, a 100-WCU job takes at least one second including writes
        // and backoff. Slow jobs earn no credits for subsequent messages.
        // This is per-job average pacing: sends can burst within a job, and
        // this is not a global limiter. One shared FIFO group serializes production.
        const duration = Math.ceil(1000 * offeredUnits / this.writeUnitsPerSecond);
        const delay = Math.ceil(startedAt + duration - performance.now());
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }

  public getFeed(ownerAlias: string, pageSize: number, after: StatusCursor | null) {
    return this.getPage(ownerAlias, pageSize, after);
  }
}
