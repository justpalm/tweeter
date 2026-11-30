"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.dynamoDocumentClient = void 0;
// AI-assisted: see AI-ATTRIBUTION.md
const client_dynamodb_1 = require("@aws-sdk/client-dynamodb");
const lib_dynamodb_1 = require("@aws-sdk/lib-dynamodb");
// Shared by the DAOs in each Lambda execution environment and reused across warm invocations.
exports.dynamoDocumentClient = lib_dynamodb_1.DynamoDBDocumentClient.from(new client_dynamodb_1.DynamoDBClient({}));
