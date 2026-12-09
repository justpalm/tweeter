// AI-assisted: see AI-ATTRIBUTION.md
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { MessageQueue } from "../MessageQueue";

// One client per execution environment, reused for both queues and warm calls.
const sqsClient = new SQSClient({});

/** Sends one JSON message to a standard SQS queue. No worker/API wiring here. */
export class SQSMessageQueue<T> implements MessageQueue<T> {
  public constructor(
    private readonly queueUrl: string,
    private readonly client: SQSClient = sqsClient,
  ) {
    if (!queueUrl.trim()) throw new Error("SQS queue URL is required");
  }

  public async send(message: T): Promise<void> {
    const body = JSON.stringify(message);
    if (body === undefined) throw new Error("Queue message must be JSON serializable");
    // Await acceptance. SDK errors (including ambiguous timeouts) must reach the
    // caller; do not add an application retry loop that could hide uncertainty.
    const result = await this.client.send(new SendMessageCommand({
      QueueUrl: this.queueUrl,
      MessageBody: body,
    }));
    if (!result.MessageId?.trim()) {
      throw new Error("SQS message acceptance could not be confirmed");
    }
  }
}
