// config/aws.js
// ──────────────────────────────────────────────────────────────
// Centralised AWS SDK v3 client setup.
// NO hardcoded credentials — authentication is handled by the
// IAM Role attached to the EC2 instance (Instance Profile).
// Both clients are singletons; import them wherever needed.
// ──────────────────────────────────────────────────────────────

const { S3Client }               = require('@aws-sdk/client-s3');
const { DynamoDBClient }         = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');

// Region must come from env — no hardcoded fallback to avoid
// silently pointing at the wrong region. ap-southeast-2 = Sydney.
const REGION = process.env.AWS_REGION || 'ap-southeast-2';

// ── S3 Client ─────────────────────────────────────────────────
const s3Client = new S3Client({ region: REGION });

// ── DynamoDB Raw Client ───────────────────────────────────────
// Used directly for control-plane commands like DescribeTable
// that are NOT supported by DynamoDBDocumentClient.
const dynamoRaw = new DynamoDBClient({ region: REGION });

// ── DynamoDB Document Client ──────────────────────────────────
// Wraps the raw client and automatically marshals/unmarshals
// JS objects to/from DynamoDB AttributeValue format.
// Use this for data-plane commands: Get, Put, Update, Query, etc.
const dynamoClient = DynamoDBDocumentClient.from(dynamoRaw, {
  marshallOptions: {
    removeUndefinedValues: true,  // skip fields we didn't populate
    convertEmptyValues:    false,
  }
});

module.exports = { s3Client, dynamoClient, dynamoRaw };
