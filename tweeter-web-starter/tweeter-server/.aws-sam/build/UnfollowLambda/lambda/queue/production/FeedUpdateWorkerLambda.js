"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.handler = void 0;
// AI-assisted: see AI-ATTRIBUTION.md
const AWSDAOFactory_1 = require("../../../model/dao/factory/AWSDAOFactory");
const FeedUpdateWorker_1 = require("../../../model/worker/FeedUpdateWorker");
const FeedUpdateWorkerLambda_1 = require("../FeedUpdateWorkerLambda");
let configuredHandler;
/** Production entrypoint. Future SQS mapping must enable ReportBatchItemFailures. */
const handler = async (event) => {
    if (!configuredHandler) {
        const feeds = new AWSDAOFactory_1.AWSDAOFactory().getFeedDAO();
        configuredHandler = (0, FeedUpdateWorkerLambda_1.createFeedUpdateWorkerHandler)(new FeedUpdateWorker_1.FeedUpdateWorker(feeds));
    }
    return configuredHandler(event);
};
exports.handler = handler;
