// AI-assisted: see AI-ATTRIBUTION.md
import type { FeedUpdateMessage, PostMessage } from "./StatusMessages";

/** Transport-independent dependency supplied to services/workers by injection.
 * Resolve only after the queue confirms acceptance; reject on failure or an
 * unconfirmed send. Rejection does not prove that the message was never accepted.
 * Acceptance does not mean that a worker has completed delivery.
 */
export interface MessageQueue<T> {
  send(message: T): Promise<void>;
}

export type PostQueue = MessageQueue<PostMessage>;
export type FeedUpdateQueue = MessageQueue<FeedUpdateMessage>;
