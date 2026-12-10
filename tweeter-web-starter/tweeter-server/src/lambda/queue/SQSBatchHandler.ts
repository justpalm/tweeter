// AI-assisted: see AI-ATTRIBUTION.md

/** Minimal structural subset of the Lambda SQS event; no SDK/runtime dependency. */
export interface SQSBatchEvent {
  readonly Records: readonly { readonly messageId: string; readonly body: string }[];
}

export interface SQSBatchResponse {
  batchItemFailures: { itemIdentifier: string }[];
}

/** Event-source mappings MUST enable ReportBatchItemFailures.
 * Parse and await each record independently; never include user content/errors
 * in the response. Successful records are omitted so only failures are retried.
 */
export function createSQSBatchHandler<T>(
  parse: (body: string) => T,
  worker: { process(message: T): Promise<void> },
  stopOnFailure = false,
): (event: SQSBatchEvent) => Promise<SQSBatchResponse> {
  return async event => {
    const batchItemFailures: SQSBatchResponse["batchItemFailures"] = [];
    let failed = false;
    for (const record of event.Records) {
      // FIFO must retry the failed record AND its unprocessed suffix in order.
      if (failed) {
        batchItemFailures.push({ itemIdentifier: record.messageId });
        continue;
      }
      try {
        await worker.process(parse(record.body));
      } catch {
        batchItemFailures.push({ itemIdentifier: record.messageId });
        failed = stopOnFailure;
      }
    }
    return { batchItemFailures };
  };
}
