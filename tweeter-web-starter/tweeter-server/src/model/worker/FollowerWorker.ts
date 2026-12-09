// AI-assisted: see AI-ATTRIBUTION.md
import type { AliasPage, FollowDAO } from "../dao/FollowDAO";
import type { FeedUpdateQueue } from "../queue/MessageQueue";
import { MAX_FEED_JOB_RECIPIENTS, type PostMessage } from "../queue/StatusMessages";

/** Processes one already-validated post message, not an SQS event.
 * Membership is read at worker time through the eventually consistent follower
 * index. A retry starts from the beginning and may publish duplicate jobs;
 * downstream feed writes must retain the saved status's deterministic keys.
 */
export class FollowerWorker {
  public constructor(
    private readonly follows: Pick<FollowDAO, "getFollowers">,
    private readonly feedUpdates: FeedUpdateQueue,
  ) {}

  public async process(message: PostMessage): Promise<void> {
    let afterAlias: string | null = null;
    while (true) {
      const page: AliasPage = await this.follows.getFollowers(
        message.status.user.alias, MAX_FEED_JOB_RECIPIENTS, afterAlias,
      );
      if (page.aliases.length === 0) {
        if (page.hasMore) throw new Error("Follower page has no continuation alias");
        return;
      }
      // The DAO limits pages to 100. Keep only this page/job in memory and wait
      // for confirmed acceptance before reading the next page. Failures escape.
      await this.feedUpdates.send({
        version: 1, status: message.status, recipientAliases: page.aliases,
      });
      if (!page.hasMore) return;
      afterAlias = page.aliases[page.aliases.length - 1];
    }
  }
}
