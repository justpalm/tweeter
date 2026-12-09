// AI-assisted: see AI-ATTRIBUTION.md
import { AWSDAOFactory } from "../../../model/dao/factory/AWSDAOFactory";
import { FeedUpdateWorker } from "../../../model/worker/FeedUpdateWorker";
import { createFeedUpdateWorkerHandler } from "../FeedUpdateWorkerLambda";
import type { SQSBatchEvent, SQSBatchResponse } from "../SQSBatchHandler";

let configuredHandler: ReturnType<typeof createFeedUpdateWorkerHandler> | undefined;

/** Production entrypoint. Future SQS mapping must enable ReportBatchItemFailures. */
export const handler = async (event: SQSBatchEvent): Promise<SQSBatchResponse> => {
  if (!configuredHandler) {
    const feeds = new AWSDAOFactory().getFeedDAO();
    configuredHandler = createFeedUpdateWorkerHandler(new FeedUpdateWorker(feeds));
  }
  return configuredHandler(event);
};
