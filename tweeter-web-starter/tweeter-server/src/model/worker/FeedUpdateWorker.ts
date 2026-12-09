// AI-assisted: see AI-ATTRIBUTION.md
import type { FeedDAO } from "../dao/FeedDAO";
import type { FeedUpdateMessage } from "../queue/StatusMessages";

/** Processes one already-validated job (1-100 recipients), not an SQS event.
 * The DAO owns database batching/retries and resolves only after all writes.
 * Preserve the saved status so replay targets the same deterministic feed rows.
 */
export class FeedUpdateWorker {
  public constructor(private readonly feeds: Pick<FeedDAO, "addToFeeds">) {}

  public async process(message: FeedUpdateMessage): Promise<void> {
    await this.feeds.addToFeeds(message.recipientAliases, message.status);
  }
}
