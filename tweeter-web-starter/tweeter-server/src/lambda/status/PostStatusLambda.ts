// AI-assisted: see AI-ATTRIBUTION.md
import { validatePostStatusRequest } from "../validation/RequestValidation";
import type { PostStatusRequest, PostStatusResponse } from "tweeter-shared";
import { StatusService } from "../../model/service/StatusService";
import { AWSDAOFactory } from "../../model/dao/factory/AWSDAOFactory";
import { SQSMessageQueue } from "../../model/queue/sqs/SQSMessageQueue";
import type { PostMessage } from "../../model/queue/StatusMessages";

export const handler = async (
  request: PostStatusRequest,
): Promise<PostStatusResponse> => {
  validatePostStatusRequest(request);
  const queueUrl = process.env.POST_QUEUE_URL;
  if (!queueUrl?.trim()) throw new Error("internal-server-error: POST_QUEUE_URL is required");
  await new StatusService(new AWSDAOFactory(), undefined, new SQSMessageQueue<PostMessage>(queueUrl))
    .postStatus(request.token, request.newStatus);
  return { success: true, message: null };
};
