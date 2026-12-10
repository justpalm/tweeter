// AI-assisted: see AI-ATTRIBUTION.md
import { validatePostStatusRequest } from "../validation/RequestValidation";
import type { PostStatusRequest, PostStatusResponse } from "tweeter-shared";
import { StatusService } from "../../model/service/StatusService";
import { AWSDAOFactory } from "../../model/dao/factory/AWSDAOFactory";
import { SQSMessageQueue } from "../../model/queue/sqs/SQSMessageQueue";
import type { PostMessage } from "../../model/queue/StatusMessages";
import { assertFeedStatusBudget } from "../../model/dao/dynamodb/DynamoFeedBudget";

export const handler = async (
  request: PostStatusRequest,
): Promise<PostStatusResponse> => {
  validatePostStatusRequest(request);
  const queueUrl = process.env.POST_QUEUE_URL;
  if (!queueUrl?.trim()) throw new Error("internal-server-error: POST_QUEUE_URL is required");
  // Reserve 64 UTF-8 bytes for recipient keys without scanning followers here.
  // Longer recipient aliases still receive copies; those may cost extra WCUs.
  await new StatusService(new AWSDAOFactory(), undefined, new SQSMessageQueue<PostMessage>(queueUrl),
    status => assertFeedStatusBudget(status, 64))
    .postStatus(request.token, request.newStatus);
  return { success: true, message: null };
};
