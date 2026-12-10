"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.handler = void 0;
// AI-assisted: see AI-ATTRIBUTION.md
const RequestValidation_1 = require("../validation/RequestValidation");
const StatusService_1 = require("../../model/service/StatusService");
const AWSDAOFactory_1 = require("../../model/dao/factory/AWSDAOFactory");
const SQSMessageQueue_1 = require("../../model/queue/sqs/SQSMessageQueue");
const DynamoFeedBudget_1 = require("../../model/dao/dynamodb/DynamoFeedBudget");
const handler = async (request) => {
    (0, RequestValidation_1.validatePostStatusRequest)(request);
    const queueUrl = process.env.POST_QUEUE_URL;
    if (!queueUrl?.trim())
        throw new Error("internal-server-error: POST_QUEUE_URL is required");
    // Reserve 64 UTF-8 bytes for recipient keys without scanning followers here.
    // Longer recipient aliases still receive copies; those may cost extra WCUs.
    await new StatusService_1.StatusService(new AWSDAOFactory_1.AWSDAOFactory(), undefined, new SQSMessageQueue_1.SQSMessageQueue(queueUrl), status => (0, DynamoFeedBudget_1.assertFeedStatusBudget)(status, 64))
        .postStatus(request.token, request.newStatus);
    return { success: true, message: null };
};
exports.handler = handler;
