// AI-assisted: see AI-ATTRIBUTION.md
import type { StatusDto } from "tweeter-shared";
import { estimateDynamoItemBytes } from "./DynamoItemSize";
import { statusItem } from "./DynamoStatusStore";

export const SINGLE_WRITE_ITEM_BYTES = 1024;

/** Concrete storage policy, suitable for injection at the posting boundary.
 * The caller must explicitly choose the recipient-alias reservation. Longer
 * recipients are a separate compatibility decision, not a hidden guarantee.
 */
export function assertFeedStatusBudget(status: StatusDto, recipientAliasBytes: number): void {
  if (!Number.isSafeInteger(recipientAliasBytes) || recipientAliasBytes < 0) {
    throw new Error("Invalid recipient alias byte budget");
  }
  const item = statusItem(status.user.alias, status);
  const authorAliasBytes = Buffer.byteLength(status.user.alias, "utf8");
  // Also fit the author's story row when its key is longer than the reservation.
  const bytes = estimateDynamoItemBytes(item) + Math.max(0, recipientAliasBytes - authorAliasBytes);
  if (bytes > SINGLE_WRITE_ITEM_BYTES) {
    throw new Error("bad-request: Post is too large. Shorten the text; your author information also counts toward the size limit.");
  }
}
