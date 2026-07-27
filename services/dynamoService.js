// services/dynamoService.js
// ──────────────────────────────────────────────────────────────
// All DynamoDB operations for the PortfolioUsers table.
//
// Table Schema:
//   Table Name : PortfolioUsers
//   Partition Key (PK): slug (String)
//   No Sort Key needed — each user has one portfolio entry
//
// We use DynamoDBDocumentClient from @aws-sdk/lib-dynamodb so we
// work with plain JS objects instead of raw DynamoDB attribute maps.
// ──────────────────────────────────────────────────────────────

// All command imports at the top level — never inside function bodies.
// Importing inside a function body re-resolves the module cache on every
// call and makes the dependency invisible at a glance.
const { PutCommand, GetCommand, UpdateCommand, ScanCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { dynamoClient } = require('../config/aws');

const TABLE = process.env.DYNAMODB_TABLE || 'PortfolioUsers';

/**
 * Save (or overwrite) a portfolio record in DynamoDB.
 * Called after all S3 uploads succeed.
 *
 * @param {Object} item - Portfolio metadata
 * @param {string} item.slug         - Primary key — URL-safe identifier
 * @param {string} item.name         - Full name
 * @param {string} item.email        - Email address
 * @param {string} item.title        - Job title / role
 * @param {string} item.summary      - Bio / summary
 * @param {string[]} item.skills     - Array of skill strings
 * @param {string} item.photoUrl     - S3 public URL of profile photo
 * @param {string} item.resumeKey    - S3 key of private resume PDF
 * @param {string} item.portfolioUrl - S3 public URL of portfolio HTML
 * @returns {Promise<void>}
 */
async function savePortfolio(item) {
  const record = {
    slug:         item.slug,
    name:         item.name,
    email:        item.email      || null,
    title:        item.title      || null,
    summary:      item.summary    || null,
    skills:       item.skills     || [],
    photoUrl:     item.photoUrl   || null,
    // Store the S3 KEY (not URL) for resumes so we can generate
    // pre-signed URLs on demand without storing expiring tokens.
    resumeKey:    item.resumeKey  || null,
    portfolioUrl: item.portfolioUrl,
    createdAt:    new Date().toISOString(),
  };

  await dynamoClient.send(new PutCommand({
    TableName: TABLE,
    Item:      record,
    // No ConditionExpression — re-uploading the same name overwrites the record.
    // Add ConditionExpression: 'attribute_not_exists(slug)' to block overwrites.
  }));

  console.log(`[DynamoDB] Saved record for slug: ${item.slug}`);
}

/**
 * Fetch a single portfolio record by slug.
 *
 * @param {string} slug - The portfolio's URL slug
 * @returns {Promise<Object|null>} The portfolio record, or null if not found
 */
async function getPortfolioBySlug(slug) {
  const result = await dynamoClient.send(new GetCommand({
    TableName: TABLE,
    Key:       { slug },
    // Only fetch fields we actually need to display
    ProjectionExpression:
      'slug, #n, email, title, summary, skills, photoUrl, resumeKey, portfolioUrl, createdAt',
    ExpressionAttributeNames: {
      '#n': 'name', // 'name' is a reserved word in DynamoDB expressions
    }
  }));

  return result.Item || null;
}

/**
 * Atomically increment the viewCount for a portfolio.
 * Uses DynamoDB's ADD expression — safe for concurrent requests
 * across multiple EC2 instances with no race conditions.
 *
 * @param {string} slug
 * @returns {Promise<void>}
 */
async function incrementViewCount(slug) {
  await dynamoClient.send(new UpdateCommand({
    TableName:                 TABLE,
    Key:                       { slug },
    UpdateExpression:          'ADD viewCount :inc',
    ExpressionAttributeValues: { ':inc': 1 },
    // Only increment if the item exists — don't create ghost records.
    ConditionExpression:       'attribute_exists(slug)',
  }));
}

/**
 * Scan the entire PortfolioUsers table and return all records.
 * Uses pagination to handle tables larger than DynamoDB's 1 MB page limit.
 * For the admin dashboard — not exposed on any public route.
 *
 * @returns {Promise<Object[]>} Array of all portfolio records
 */
async function getAllPortfolios() {
  const items = [];
  let lastKey  = undefined;

  do {
    const params = {
      TableName: TABLE,
      // Fetch every attribute including the private resumeKey (admin only)
      ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
    };

    const result = await dynamoClient.send(new ScanCommand(params));
    if (result.Items) items.push(...result.Items);
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);

  console.log(`[DynamoDB] getAllPortfolios — returned ${items.length} records`);
  return items;
}

/**
 * Delete a portfolio record from DynamoDB by slug.
 *
 * @param {string} slug - Primary key of the record to delete
 * @returns {Promise<void>}
 */
async function deletePortfolio(slug) {
  await dynamoClient.send(new DeleteCommand({
    TableName: TABLE,
    Key:       { slug },
  }));
  console.log(`[DynamoDB] Deleted record for slug: ${slug}`);
}

module.exports = { savePortfolio, getPortfolioBySlug, incrementViewCount, getAllPortfolios, deletePortfolio };
