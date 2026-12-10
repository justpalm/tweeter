"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FeedUpdateWorker = void 0;
/** Processes one already-validated job (1-100 recipients), not an SQS event.
 * The DAO owns database batching/retries and resolves only after all writes.
 * Preserve the saved status so replay targets the same deterministic feed rows.
 */
class FeedUpdateWorker {
    feeds;
    constructor(feeds) {
        this.feeds = feeds;
    }
    async process(message) {
        await this.feeds.addToFeeds(message.recipientAliases, message.status);
    }
}
exports.FeedUpdateWorker = FeedUpdateWorker;
