// AI-assisted: see AI-ATTRIBUTION.md
import type { StatusDto } from "tweeter-shared";
import type { DAOFactory } from "../dao/factory/DAOFactory";
import type { StatusCursor } from "../dao/StoryDAO";
import type { PostQueue } from "../queue/MessageQueue";
import { AuthorizationService } from "./AuthorizationService";

export class StatusService {
  // The saved-status storage policy is injected at the production boundary.
  public constructor(
    private readonly daoFactory: DAOFactory,
    private readonly now = () => Date.now(),
    private readonly postQueue?: PostQueue,
    private readonly validateSavedStatus: (status: StatusDto) => void = () => {},
  ) {}

  public loadMoreStoryItems(token: string, userAlias: string, pageSize: number,
    lastItem: StatusDto | null): Promise<[StatusDto[], boolean]> {
    return this.loadPage(token, userAlias, pageSize, lastItem, true);
  }

  public loadMoreFeedItems(token: string, userAlias: string, pageSize: number,
    lastItem: StatusDto | null): Promise<[StatusDto[], boolean]> {
    return this.loadPage(token, userAlias, pageSize, lastItem, false);
  }

  private async loadPage(token: string, userAlias: string, pageSize: number,
    lastItem: StatusDto | null, story: boolean): Promise<[StatusDto[], boolean]> {
    await new AuthorizationService(this.daoFactory).authenticate(token);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      throw new Error("bad-request: Page size must be an integer from 1 to 100");
    }
    await this.requireUser(userAlias);
    if (story && lastItem && lastItem.user.alias !== userAlias) {
      throw new Error("bad-request: Story cursor must belong to the requested author");
    }
    const after: StatusCursor | null = lastItem === null ? null
      : { authorAlias: lastItem.user.alias, timestamp: lastItem.timestamp };
    const page = await (story ? this.daoFactory.getStoryDAO().getStory(userAlias, pageSize, after)
      : this.daoFactory.getFeedDAO().getFeed(userAlias, pageSize, after));
    return [page.items, page.hasMore];
  }

  public async postStatus(token: string, newStatus: StatusDto): Promise<void> {
    const authorAlias = await new AuthorizationService(this.daoFactory).authenticate(token);
    const author = await this.requireUser(authorAlias);
    if (typeof newStatus.post !== "string" || !newStatus.post.trim()) {
      throw new Error("bad-request: Post must not be blank");
    }
    // Bound the materialized record comfortably below DynamoDB's item limit.
    if (Buffer.byteLength(newStatus.post, "utf8") > 10_000) {
      throw new Error("bad-request: Post must not exceed 10000 UTF-8 bytes");
    }
    // Reads need no queue, but posting must fail before saving if none is wired.
    if (!this.postQueue) throw new Error("internal-server-error: Post queue is required");
    const story = this.daoFactory.getStoryDAO();
    let status: StatusDto = { post: newStatus.post, user: author.dto, timestamp: this.now() };
    for (let attempt = 0; attempt < 10; attempt++) {
      this.validateSavedStatus(status);
      if (await story.createStatus(status)) {
        try {
          // Acceptance is not completed delivery. Preserve the exact saved identity.
          await this.postQueue.send({ version: 1, status });
        } catch {
          // A failed/ambiguous send may already have been accepted. Keep the story;
          // never roll back, resave, or retry the entire post automatically.
          throw new Error("internal-server-error: Story saved, but feed delivery acceptance could not be confirmed; posting again may create a duplicate");
        }
        return;
      }
      // Conditional insertion handles concurrent posts from the same author.
      // Feed ties between different authors are resolved by the author key.
      status = { ...status, timestamp: status.timestamp + 1 };
    }
    throw new Error("internal-server-error: Posting timestamp busy; please retry");
  }

  private async requireUser(alias: string) {
    const user = await this.daoFactory.getUserDAO().getUserByAlias(alias);
    if (!user) throw new Error("bad-request: User not found");
    return user;
  }
}
