"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SINGLE_WRITE_ITEM_BYTES = void 0;
exports.assertFeedStatusBudget = assertFeedStatusBudget;
const DynamoItemSize_1 = require("./DynamoItemSize");
const DynamoStatusStore_1 = require("./DynamoStatusStore");
exports.SINGLE_WRITE_ITEM_BYTES = 1024;
/** Concrete storage policy, suitable for injection at the posting boundary.
 * The caller must explicitly choose the recipient-alias reservation. Longer
 * recipients are a separate compatibility decision, not a hidden guarantee.
 */
function assertFeedStatusBudget(status, recipientAliasBytes) {
    if (!Number.isSafeInteger(recipientAliasBytes) || recipientAliasBytes < 0) {
        throw new Error("Invalid recipient alias byte budget");
    }
    const item = (0, DynamoStatusStore_1.statusItem)(status.user.alias, status);
    const authorAliasBytes = Buffer.byteLength(status.user.alias, "utf8");
    // Also fit the author's story row when its key is longer than the reservation.
    const bytes = (0, DynamoItemSize_1.estimateDynamoItemBytes)(item) + Math.max(0, recipientAliasBytes - authorAliasBytes);
    if (bytes > exports.SINGLE_WRITE_ITEM_BYTES) {
        throw new Error("bad-request: Post is too large. Shorten the text; your author information also counts toward the size limit.");
    }
}
