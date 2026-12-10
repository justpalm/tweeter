"use strict";
// AI-assisted: see AI-ATTRIBUTION.md
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSQSBatchHandler = createSQSBatchHandler;
/** Future event-source mappings MUST enable ReportBatchItemFailures.
 * Parse and await each record independently; never include user content/errors
 * in the response. Successful records are omitted so only failures are retried.
 */
function createSQSBatchHandler(parse, worker) {
    return async (event) => {
        const batchItemFailures = [];
        for (const record of event.Records) {
            try {
                await worker.process(parse(record.body));
            }
            catch {
                batchItemFailures.push({ itemIdentifier: record.messageId });
            }
        }
        return { batchItemFailures };
    };
}
