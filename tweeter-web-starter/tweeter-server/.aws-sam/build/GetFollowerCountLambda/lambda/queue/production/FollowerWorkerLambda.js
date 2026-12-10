"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.handler = void 0;
// AI-assisted: see AI-ATTRIBUTION.md
const AWSDAOFactory_1 = require("../../../model/dao/factory/AWSDAOFactory");
const SQSMessageQueue_1 = require("../../../model/queue/sqs/SQSMessageQueue");
const FollowerWorker_1 = require("../../../model/worker/FollowerWorker");
const FollowerWorkerLambda_1 = require("../FollowerWorkerLambda");
let configuredHandler;
/** Production entrypoint. Future SQS mapping must enable ReportBatchItemFailures. */
const handler = async (event) => {
    if (!configuredHandler) {
        const queueUrl = process.env.FEED_UPDATE_QUEUE_URL;
        if (!queueUrl?.trim())
            throw new Error("FEED_UPDATE_QUEUE_URL is required");
        // Validate configuration before processing records; cache only successful setup.
        const follows = new AWSDAOFactory_1.AWSDAOFactory().getFollowDAO();
        configuredHandler = (0, FollowerWorkerLambda_1.createFollowerWorkerHandler)(new FollowerWorker_1.FollowerWorker(follows, new SQSMessageQueue_1.SQSMessageQueue(queueUrl)));
    }
    return configuredHandler(event);
};
exports.handler = handler;
