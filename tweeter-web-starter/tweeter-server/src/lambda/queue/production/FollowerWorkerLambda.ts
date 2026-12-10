// AI-assisted: see AI-ATTRIBUTION.md
import { AWSDAOFactory } from "../../../model/dao/factory/AWSDAOFactory";
import { SQSMessageQueue } from "../../../model/queue/sqs/SQSMessageQueue";
import type { FeedUpdateMessage } from "../../../model/queue/StatusMessages";
import { FollowerWorker } from "../../../model/worker/FollowerWorker";
import { createFollowerWorkerHandler } from "../FollowerWorkerLambda";
import type { SQSBatchEvent, SQSBatchResponse } from "../SQSBatchHandler";

let configuredHandler: ReturnType<typeof createFollowerWorkerHandler> | undefined;

/** Production entrypoint. Future SQS mapping must enable ReportBatchItemFailures. */
export const handler = async (event: SQSBatchEvent): Promise<SQSBatchResponse> => {
  if (!configuredHandler) {
    const queueUrl = process.env.FEED_UPDATE_QUEUE_URL;
    if (!queueUrl?.trim()) throw new Error("FEED_UPDATE_QUEUE_URL is required");
    // Validate configuration before processing records; cache only successful setup.
    const follows = new AWSDAOFactory().getFollowDAO();
    configuredHandler = createFollowerWorkerHandler(new FollowerWorker(
      // One global group, not one per author: all jobs share the 100-WCU budget.
      follows, new SQSMessageQueue<FeedUpdateMessage>(queueUrl, undefined, "feed-writes"),
    ));
  }
  return configuredHandler(event);
};
