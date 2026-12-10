"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createFeedUpdateWorkerHandler = createFeedUpdateWorkerHandler;
// AI-assisted: see AI-ATTRIBUTION.md
const StatusMessages_1 = require("../../model/queue/StatusMessages");
const SQSBatchHandler_1 = require("./SQSBatchHandler");
/** Injectable boundary; production DAO construction lives in ./production. */
function createFeedUpdateWorkerHandler(worker) {
    return (0, SQSBatchHandler_1.createSQSBatchHandler)(StatusMessages_1.parseFeedUpdateMessage, worker);
}
