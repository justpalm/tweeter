"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.estimateDynamoItemBytes = estimateDynamoItemBytes;
// AI-assisted: see AI-ATTRIBUTION.md
// Capacity sizing, not JSON wire size or storage-billing overhead. See:
// https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/CapacityUnitCalculations.html
// Numbers use DynamoDB's conservative 21-byte maximum rather than relying on
// its approximate significant-digit formula at the 1-KiB boundary.
function estimateDynamoItemBytes(item) {
    return attributes(item);
}
function attributes(item) {
    return Object.entries(item).reduce((size, [name, value]) => size + Buffer.byteLength(name, "utf8") + valueBytes(value), 0);
}
function valueBytes(value) {
    if (typeof value === "string")
        return Buffer.byteLength(value, "utf8");
    if (typeof value === "number" && Number.isFinite(value))
        return 21;
    if (value === null || typeof value === "boolean")
        return 1;
    if (Buffer.isBuffer(value))
        return value.length;
    if (Array.isArray(value))
        return 3 + value.reduce((size, entry) => size + 1 + valueBytes(entry), 0);
    if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
        const map = value;
        return 3 + Object.keys(map).length + attributes(map);
    }
    // Fail closed if the stored shape changes to an unsupported attribute type.
    throw new Error("Unsupported DynamoDB attribute for capacity sizing");
}
