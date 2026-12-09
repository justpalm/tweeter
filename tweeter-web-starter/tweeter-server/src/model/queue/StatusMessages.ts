// AI-assisted: see AI-ATTRIBUTION.md
import type { StatusDto } from "tweeter-shared";

export const MAX_FEED_JOB_RECIPIENTS = 100;

/** The status must already be saved, with its server-assigned profile/timestamp.
 * Workers preserve it unchanged so retries address the same stored feed rows.
 * These are internal contracts, separate from the HTTP request/response DTOs.
 */
export interface PostMessage {
  readonly version: 1;
  readonly status: StatusDto;
}

export interface FeedUpdateMessage extends PostMessage {
  readonly recipientAliases: readonly string[];
}

function invalidMessage(): never {
  // Do not include message bodies (which contain user content) in errors.
  throw new Error("Invalid status queue message");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonblankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function readEnvelope(body: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(body); } catch { return invalidMessage(); }
  if (!isObject(value) || value.version !== 1) return invalidMessage();
  return value;
}

function readStatus(value: unknown): StatusDto {
  if (!isObject(value) || !isNonblankString(value.post) ||
      Buffer.byteLength(value.post, "utf8") > 10_000 ||
      typeof value.timestamp !== "number" || !Number.isSafeInteger(value.timestamp) || value.timestamp < 0 ||
      !isObject(value.user)) return invalidMessage();
  const user = value.user;
  if (!isNonblankString(user.alias) || typeof user.firstName !== "string" ||
      typeof user.lastName !== "string" || typeof user.imageUrl !== "string") return invalidMessage();
  // Copy only contract fields, without normalizing the saved identity/content.
  return { post: value.post, timestamp: value.timestamp, user: {
    alias: user.alias, firstName: user.firstName, lastName: user.lastName, imageUrl: user.imageUrl,
  } };
}

/** Validate untrusted JSON at the worker boundary; ignore unknown fields. */
export function parsePostMessage(body: string): PostMessage {
  const value = readEnvelope(body);
  return { version: 1, status: readStatus(value.status) };
}

export function parseFeedUpdateMessage(body: string): FeedUpdateMessage {
  const value = readEnvelope(body);
  const aliases = value.recipientAliases;
  if (!Array.isArray(aliases) || aliases.length < 1 || aliases.length > MAX_FEED_JOB_RECIPIENTS ||
      !aliases.every(isNonblankString)) return invalidMessage();
  return { version: 1, status: readStatus(value.status), recipientAliases: [...aliases] };
}
