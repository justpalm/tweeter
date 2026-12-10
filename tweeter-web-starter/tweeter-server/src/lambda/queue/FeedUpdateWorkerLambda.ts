// AI-assisted: see AI-ATTRIBUTION.md
import { parseFeedUpdateMessage } from "../../model/queue/StatusMessages";
import type { FeedUpdateWorker } from "../../model/worker/FeedUpdateWorker";
import { createSQSBatchHandler } from "./SQSBatchHandler";

/** Injectable boundary; production DAO construction lives in ./production. */
export function createFeedUpdateWorkerHandler(worker: Pick<FeedUpdateWorker, "process">) {
  return createSQSBatchHandler(parseFeedUpdateMessage, worker, true);
}
