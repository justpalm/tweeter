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
        (!Number.isFinite(writeUnitsPerSecond) || writeUnitsPerSecond <= 0 || writeUnitsPerSecond > 50)) {
      throw new Error("Feed write rate must be greater than zero and at most 50 WCUs per second per worker");
    }
  }

  public async addToFeeds(recipientAliases: readonly string[], status: StatusDto): Promise<void> {
    const aliases = [...new Set(recipientAliases)];
    for (let offset = 0; offset < aliases.length; offset += 25) {
      let pending = aliases.slice(offset, offset + 25).map(alias => ({ PutRequest: { Item: statusItem(alias, status) } }));
      for (let attempt = 0; pending.length; attempt++) {
        if (this.writeUnitsPerSecond !== undefined) {
          const units = pending.reduce((sum, write) =>
            sum + Math.ceil(estimateDynamoItemBytes(write.PutRequest.Item) / 1024), 0);
          // Prepay every application send, including subset retries and replayed
          // jobs; no accumulated idle credits or initial full-batch burst.
          // This smooths offered load. It is NOT a global rate limiter: SDK-owned
          // retries occur inside send(), and other writers are outside this DAO.
          await new Promise(resolve => setTimeout(resolve, Math.ceil(1000 * units / this.writeUnitsPerSecond!)));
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
  }

  public getFeed(ownerAlias: string, pageSize: number, after: StatusCursor | null) {
    return this.getPage(ownerAlias, pageSize, after);
  }
}
