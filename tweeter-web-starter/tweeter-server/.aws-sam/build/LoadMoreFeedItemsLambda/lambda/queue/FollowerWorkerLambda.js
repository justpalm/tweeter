"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createFollowerWorkerHandler = createFollowerWorkerHandler;
// AI-assisted: see AI-ATTRIBUTION.md
const StatusMessages_1 = require("../../model/queue/StatusMessages");
const SQSBatchHandler_1 = require("./SQSBatchHandler");
/** Injectable boundary; production DAO/queue construction lives in ./production. */
function createFollowerWorkerHandler(worker) {
    return (0, SQSBatchHandler_1.createSQSBatchHandler)(StatusMessages_1.parsePostMessage, worker);
}
