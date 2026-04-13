#!/usr/bin/env node
// scripts/createDynamoTable.js
// ──────────────────────────────────────────────────────────────
// Run this ONCE from your local machine or EC2 to create the
// PortfolioUsers DynamoDB table.
//
// Usage:
//   AWS_REGION=ap-southeast-2 node scripts/createDynamoTable.js
//
// Requires your local AWS credentials to have:
//   dynamodb:CreateTable
//   dynamodb:DescribeTable
// ──────────────────────────────────────────────────────────────

const {
  DynamoDBClient,
  CreateTableCommand,
  DescribeTableCommand,
  waitUntilTableExists,
} = require('@aws-sdk/client-dynamodb');

// Default to ap-southeast-2 (Sydney) — matches the deployed environment.
const REGION = process.env.AWS_REGION     || 'ap-southeast-2';
const TABLE  = process.env.DYNAMODB_TABLE || 'PortfolioUsers';

const client = new DynamoDBClient({ region: REGION });

async function main() {
  console.log(`\nCreating DynamoDB table: ${TABLE} in ${REGION}...`);

  try {
    await client.send(new CreateTableCommand({
      TableName: TABLE,

      // ── Primary Key ────────────────────────────────────────
      // slug is the partition key (unique per portfolio).
      // No sort key needed — one portfolio per slug.
      KeySchema: [
        { AttributeName: 'slug', KeyType: 'HASH' }
      ],
      AttributeDefinitions: [
        { AttributeName: 'slug', AttributeType: 'S' }
      ],

      // ── Billing Mode ───────────────────────────────────────
      // PAY_PER_REQUEST (On-Demand) is ideal for:
      //   - Unpredictable traffic
      //   - Low or intermittent usage
      //   - No capacity planning needed
      // Switch to PROVISIONED + Auto Scaling for high-traffic prod.
      BillingMode: 'PAY_PER_REQUEST',

      // ── Tags ───────────────────────────────────────────────
      Tags: [
        { Key: 'Project',     Value: 'PortfolioCloud' },
        { Key: 'Environment', Value: 'production' },
        { Key: 'ManagedBy',   Value: 'manual-script' },
      ]
    }));

    console.log('Table creation request sent. Waiting for ACTIVE status...');

    // Wait up to 2 minutes for the table to become active
    await waitUntilTableExists(
      { client, maxWaitTime: 120 },
      { TableName: TABLE }
    );

    // Describe the table to confirm
    const desc = await client.send(new DescribeTableCommand({ TableName: TABLE }));
    const t = desc.Table;

    console.log('\n✅  Table created successfully!');
    console.log('─────────────────────────────────────');
    console.log(`  Name       : ${t.TableName}`);
    console.log(`  Status     : ${t.TableStatus}`);
    console.log(`  ARN        : ${t.TableArn}`);
    console.log(`  Billing    : PAY_PER_REQUEST (On-Demand)`);
    console.log(`  Created    : ${t.CreationDateTime}`);
    console.log('─────────────────────────────────────\n');

  } catch (err) {
    if (err.name === 'ResourceInUseException') {
      console.log(`\n⚠️  Table "${TABLE}" already exists. Nothing to do.\n`);
    } else {
      console.error('\n❌  Error creating table:', err.message);
      process.exit(1);
    }
  }
}

main();
