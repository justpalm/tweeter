// AI-assisted: see AI-ATTRIBUTION.md
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { createHash } from "node:crypto";
import type { MessageQueue } from "../MessageQueue";

// One client per execution environment, reused for both queues and warm calls.
const sqsClient = new SQSClient({});

/** Sends JSON to SQS; an explicit shared group enables FIFO serialization. */
export class SQSMessageQueue<T> implements MessageQueue<T> {
  public constructor(
    private readonly queueUrl: string,
    private readonly client: SQSClient = sqsClient,
    private readonly messageGroupId?: string,
  ) {
    if (!queueUrl.trim()) throw new Error("SQS queue URL is required");
    if (messageGroupId !== undefined && !messageGroupId.trim()) {
      throw new Error("SQS message group ID must not be blank");
    }
  }

  public async send(message: T): Promise<void> {
    const body = JSON.stringify(message);
    if (body === undefined) throw new Error("Queue message must be JSON serializable");
    // Await acceptance. SDK errors (including ambiguous timeouts) must reach the
    // caller; do not add an application retry loop that could hide uncertainty.
    const result = await this.client.send(new SendMessageCommand({
      QueueUrl: this.queueUrl,
      MessageBody: body,
      ...(this.messageGroupId === undefined ? {} : {
        MessageGroupId: this.messageGroupId,
        // Identical retries deduplicate; different recipient pages/posts do not.
        // DynamoDB's deterministic row keys remain necessary beyond SQS's window.
        MessageDeduplicationId: createHash("sha256").update(body).digest("hex"),
      }),
    }));
    if (!result.MessageId?.trim()) {
      throw new Error("SQS message acceptance could not be confirmed");
    }
  }
}
