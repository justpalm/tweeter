/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { expect, it } from "@jest/globals";
import { parseFeedUpdateMessage, parsePostMessage } from "../../../../tweeter-server/src/model/queue/StatusMessages";

const status = {
  post: "Hello 👋 @reader", timestamp: 1796256000001,
  user: { alias: "@author", firstName: "Ada", lastName: "Lovelace", imageUrl: "" },
};
const postMessage = { version: 1, status };

it("preserves the complete saved status and its identity across both queue boundaries and retries", () => {
  const post = parsePostMessage(JSON.stringify(postMessage));
  const job = { ...post, recipientAliases: ["@reader"] };
  const firstDelivery = parseFeedUpdateMessage(JSON.stringify(job));
  const retry = parseFeedUpdateMessage(JSON.stringify(firstDelivery));
  expect(post).toEqual(postMessage);
  expect(firstDelivery).toEqual(job);
  expect(retry).toEqual(firstDelivery);
});

it("copies only declared contract fields", () => {
  const body = JSON.stringify({ ...postMessage, token: "not-part-of-contract",
    status: { ...status, extra: true, user: { ...status.user, passwordHash: "excluded" } } });
  expect(parsePostMessage(body)).toEqual(postMessage);
});

it.each(["not JSON", "null", "[]", "{}", '{"version":2}', '{"version":"1"}'])(
  "rejects malformed or unsupported envelopes: %s", body => {
    expect(() => parsePostMessage(body)).toThrow("Invalid status queue message");
    expect(() => parseFeedUpdateMessage(body)).toThrow("Invalid status queue message");
  });

it.each([
  null, {}, { ...status, post: " " }, { ...status, post: 123 },
  { ...status, post: "é".repeat(5001) },
  { ...status, timestamp: "123" }, { ...status, timestamp: -1 },
  { ...status, timestamp: 1.5 }, { ...status, timestamp: Number.MAX_SAFE_INTEGER + 1 },
  { ...status, user: null }, { ...status, user: { ...status.user, alias: " " } },
  { ...status, user: { ...status.user, firstName: null } },
  { ...status, user: { ...status.user, lastName: 42 } },
  { ...status, user: { ...status.user, imageUrl: null } },
])("rejects invalid saved status %# in either queue", invalid => {
  const body = JSON.stringify({ version: 1, status: invalid, recipientAliases: ["@reader"] });
  expect(() => parsePostMessage(body)).toThrow("Invalid status queue message");
  expect(() => parseFeedUpdateMessage(body)).toThrow("Invalid status queue message");
});

it("accepts the existing 10000-byte text boundary without changing content", () => {
  const message = { ...postMessage, status: { ...status, post: "é".repeat(5000), timestamp: 0 } };
  expect(parsePostMessage(JSON.stringify(message))).toEqual(message);
});

it.each([1, 100])("accepts %i recipients", count => {
  const job = { ...postMessage, recipientAliases: Array.from({ length: count }, (_, i) => `@reader${i}`) };
  expect(parseFeedUpdateMessage(JSON.stringify(job))).toEqual(job);
});

it.each([undefined, null, "@reader", [], [""], [" "], [1], Array(101).fill("@reader")])(
  "rejects missing, empty, invalid, or oversized recipient lists %#", recipientAliases => {
    expect(() => parseFeedUpdateMessage(JSON.stringify({ ...postMessage, recipientAliases })))
      .toThrow("Invalid status queue message");
  });
