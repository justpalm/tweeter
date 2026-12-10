"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_FEED_JOB_RECIPIENTS = void 0;
exports.parsePostMessage = parsePostMessage;
exports.parseFeedUpdateMessage = parseFeedUpdateMessage;
exports.MAX_FEED_JOB_RECIPIENTS = 100;
function invalidMessage() {
    // Do not include message bodies (which contain user content) in errors.
    throw new Error("Invalid status queue message");
}
function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isNonblankString(value) {
    return typeof value === "string" && value.trim().length > 0;
}
function readEnvelope(body) {
    let value;
    try {
        value = JSON.parse(body);
    }
    catch {
        return invalidMessage();
    }
    if (!isObject(value) || value.version !== 1)
        return invalidMessage();
    return value;
}
function readStatus(value) {
    if (!isObject(value) || !isNonblankString(value.post) ||
        Buffer.byteLength(value.post, "utf8") > 10_000 ||
        typeof value.timestamp !== "number" || !Number.isSafeInteger(value.timestamp) || value.timestamp < 0 ||
        !isObject(value.user))
        return invalidMessage();
    const user = value.user;
    if (!isNonblankString(user.alias) || typeof user.firstName !== "string" ||
        typeof user.lastName !== "string" || typeof user.imageUrl !== "string")
        return invalidMessage();
    // Copy only contract fields, without normalizing the saved identity/content.
    return { post: value.post, timestamp: value.timestamp, user: {
            alias: user.alias, firstName: user.firstName, lastName: user.lastName, imageUrl: user.imageUrl,
        } };
}
/** Validate untrusted JSON at the worker boundary; ignore unknown fields. */
function parsePostMessage(body) {
    const value = readEnvelope(body);
    return { version: 1, status: readStatus(value.status) };
}
function parseFeedUpdateMessage(body) {
    const value = readEnvelope(body);
    const aliases = value.recipientAliases;
    if (!Array.isArray(aliases) || aliases.length < 1 || aliases.length > exports.MAX_FEED_JOB_RECIPIENTS ||
        !aliases.every(isNonblankString))
        return invalidMessage();
    return { version: 1, status: readStatus(value.status), recipientAliases: [...aliases] };
}
