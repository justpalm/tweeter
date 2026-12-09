// AI-assisted: see AI-ATTRIBUTION.md
import { parsePostMessage } from "../../model/queue/StatusMessages";
import type { FollowerWorker } from "../../model/worker/FollowerWorker";
import { createSQSBatchHandler } from "./SQSBatchHandler";

/** Injectable boundary; production DAO/queue construction lives in ./production. */
export function createFollowerWorkerHandler(worker: Pick<FollowerWorker, "process">) {
  return createSQSBatchHandler(parsePostMessage, worker);
}
