// routes/health.js
// ──────────────────────────────────────────────────────────────
// Health check endpoints for AWS infrastructure.
//
// WHY THIS MATTERS FOR SCALING:
//   AWS Application Load Balancer (ALB) and Auto Scaling Groups
//   (ASG) call /health every ~30 seconds per instance.
//   If this endpoint returns non-2xx, the ALB marks the instance
//   unhealthy and stops routing traffic to it.
//   The ASG then terminates and replaces it automatically.
//
// TWO ENDPOINTS:
//   GET /health       → shallow check (ALB liveness probe)
//   GET /health/deep  → checks S3 + DynamoDB reachability
// ──────────────────────────────────────────────────────────────

const express = require('express');
const router  = express.Router();

const { s3Client, dynamoRaw } = require('../config/aws');
// HeadBucketCommand is an S3 control-plane call — uses s3Client.
const { HeadBucketCommand }    = require('@aws-sdk/client-s3');
// DescribeTableCommand is a DynamoDB CONTROL-PLANE command.
// It MUST be sent via the raw DynamoDBClient, NOT DynamoDBDocumentClient.
// DynamoDBDocumentClient only handles data-plane commands (Get/Put/Update/Query).
const { DescribeTableCommand } = require('@aws-sdk/client-dynamodb');

const BUCKET = process.env.S3_BUCKET      || 'portfoliocloud-files';
const TABLE  = process.env.DYNAMODB_TABLE || 'PortfolioUsers';

// ── Shallow health check (fast — used by ALB) ─────────────────
// Returns 200 immediately. Does NOT check downstream services.
// ALB needs a response in < 5 seconds; this answers in < 1ms.
router.get('/health', (req, res) => {
  res.status(200).json({
    status:    'ok',
    service:   'portfoliocloud',
    instance:  'EC2',
    region:    process.env.AWS_REGION || 'ap-southeast-2',
    timestamp: new Date().toISOString(),
    uptime:    Math.floor(process.uptime()) + 's',
    memory: {
      heapUsedMB:  Math.round(process.memoryUsage().heapUsed  / 1024 / 1024),
      heapTotalMB: Math.round(process.memoryUsage().heapTotal / 1024 / 1024),
    }
  });
});

// ── Deep health check (checks S3 + DynamoDB) ─────────────────
// Call this manually to verify AWS connectivity.
// Do NOT use this as the ALB target — it's too slow (network calls).
router.get('/health/deep', async (req, res) => {
  const checks = { s3: 'unknown', dynamodb: 'unknown' };
  let overallOk = true;

  // Check S3 bucket accessibility
  try {
    await s3Client.send(new HeadBucketCommand({ Bucket: BUCKET }));
    checks.s3 = 'ok';
  } catch (err) {
    checks.s3 = `error: ${err.message}`;
    overallOk = false;
  }

  // Check DynamoDB table accessibility.
  // dynamoRaw is the raw DynamoDBClient (not the DocumentClient wrapper).
  // DescribeTableCommand is a control-plane call — requires the raw client.
  try {
    const result = await dynamoRaw.send(
      new DescribeTableCommand({ TableName: TABLE })
    );
    const status = result.Table?.TableStatus;
    checks.dynamodb = status === 'ACTIVE' ? 'ok' : `status: ${status}`;
    if (status !== 'ACTIVE') overallOk = false;
  } catch (err) {
    checks.dynamodb = `error: ${err.message}`;
    overallOk = false;
  }

  res.status(overallOk ? 200 : 503).json({
    status:    overallOk ? 'ok' : 'degraded',
    checks,
    timestamp: new Date().toISOString(),
    uptime:    Math.floor(process.uptime()) + 's',
  });
});

module.exports = router;
