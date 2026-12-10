"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FollowerWorker = void 0;
const StatusMessages_1 = require("../queue/StatusMessages");
/** Processes one already-validated post message, not an SQS event.
 * Membership is read at worker time through the eventually consistent follower
 * index. A retry starts from the beginning and may publish duplicate jobs;
 * downstream feed writes must retain the saved status's deterministic keys.
 */
class FollowerWorker {
    follows;
    feedUpdates;
    constructor(follows, feedUpdates) {
        this.follows = follows;
        this.feedUpdates = feedUpdates;
    }
    async process(message) {
        let afterAlias = null;
        while (true) {
            const page = await this.follows.getFollowers(message.status.user.alias, StatusMessages_1.MAX_FEED_JOB_RECIPIENTS, afterAlias);
            if (page.aliases.length === 0) {
                if (page.hasMore)
                    throw new Error("Follower page has no continuation alias");
                return;
            }
            // The DAO limits pages to 100. Keep only this page/job in memory and wait
            // for confirmed acceptance before reading the next page. Failures escape.
            await this.feedUpdates.send({
                version: 1, status: message.status, recipientAliases: page.aliases,
            });
            if (!page.hasMore)
                return;
            afterAlias = page.aliases[page.aliases.length - 1];
        }
    }
}
exports.FollowerWorker = FollowerWorker;
