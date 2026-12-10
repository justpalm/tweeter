"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SQSMessageQueue = void 0;
// AI-assisted: see AI-ATTRIBUTION.md
const client_sqs_1 = require("@aws-sdk/client-sqs");
// One client per execution environment, reused for both queues and warm calls.
const sqsClient = new client_sqs_1.SQSClient({});
/** Sends one JSON message to a standard SQS queue. No worker/API wiring here. */
class SQSMessageQueue {
    queueUrl;
    client;
    constructor(queueUrl, client = sqsClient) {
        this.queueUrl = queueUrl;
        this.client = client;
        if (!queueUrl.trim())
            throw new Error("SQS queue URL is required");
    }
    async send(message) {
        const body = JSON.stringify(message);
        if (body === undefined)
            throw new Error("Queue message must be JSON serializable");
        // Await acceptance. SDK errors (including ambiguous timeouts) must reach the
        // caller; do not add an application retry loop that could hide uncertainty.
        const result = await this.client.send(new client_sqs_1.SendMessageCommand({
            QueueUrl: this.queueUrl,
            MessageBody: body,
        }));
        if (!result.MessageId?.trim()) {
            throw new Error("SQS message acceptance could not be confirmed");
        }
    }
}
exports.SQSMessageQueue = SQSMessageQueue;
