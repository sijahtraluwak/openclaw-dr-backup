// googleDataTools.js — CK-528: BigQuery + Google Analytics read-only tools
// FIXED 2026-06-08: Per-agent auth — was shared singleton (googleAuthClient.js / CK-526).
// Now uses each agent's own OAuth credentials, same pattern as googleAITools.js.
const { google } = require("googleapis");
const path = require("path");
const fs   = require("fs");

const DML_DDL = /^\s*(INSERT|UPDATE|DELETE|MERGE|CREATE|DROP|ALTER|TRUNCATE|GRANT|REVOKE)\b/i;

// Per-agent auth — identical pattern to googleAITools.js
function getAuth(agentId) {
  const clientPath = path.join("/root/rag/agents", agentId, "google_auth", "googleClient.js");
  const client = require(clientPath);
  return client.oauth2Client;
}

function getProjectId(agentId) {
  const credsPath = path.join("/root/rag/agents", agentId, "google_auth", "credentials.json");
  try {
    const creds = require(credsPath);
    return creds.installed?.project_id || creds.web?.project_id || null;
  } catch (e) {
    return null;
  }
}

async function bqListDatasets(agentId) {
  try {
    const auth = getAuth(agentId);
    const projectId = getProjectId(agentId);
    if (!projectId) return { error: `Could not resolve GCP project for agent: ${agentId}` };
    const bq = google.bigquery({ version: "v2", auth });
    const res = await bq.datasets.list({ projectId });
    return { datasets: (res.data.datasets || []).map(d => ({
      datasetId: d.datasetReference.datasetId,
      location: d.location,
      creationTime: d.creationTime || null,
    })) };
  } catch (e) {
    return { error: e.message, details: { code: e.code } };
  }
}

async function bqRunQuery(params) {
  const { agentId, sql, maxResults = 500 } = params;
  if (!agentId) return { error: "agentId is required" };
  if (!sql || !sql.trim()) return { error: "sql is required" };
  if (DML_DDL.test(sql)) return { error: "Write operations are not allowed. Read-only queries only." };
  const cap = Math.min(maxResults, 1000);
  try {
    const auth = getAuth(agentId);
    const projectId = getProjectId(agentId);
    if (!projectId) return { error: `Could not resolve GCP project for agent: ${agentId}` };
    const bq = google.bigquery({ version: "v2", auth });
    const res = await bq.jobs.query({
      projectId,
      requestBody: { query: sql, useLegacySql: false, maxResults: cap },
    });
    const schema = (res.data.schema?.fields || []).map(f => ({ name: f.name, type: f.type }));
    const rows = (res.data.rows || []).map(r => {
      const obj = {};
      schema.forEach((f, i) => { obj[f.name] = r.f[i]?.v ?? null; });
      return obj;
    });
    return { rows, schema, totalRows: parseInt(res.data.totalRows || "0", 10) };
  } catch (e) {
    return { error: e.message, details: { code: e.code } };
  }
}

async function bqGetTable(params) {
  const { agentId, datasetId, tableId, maxResults = 50 } = params;
  if (!agentId) return { error: "agentId is required" };
  if (!datasetId || !tableId) return { error: "datasetId and tableId are required" };
  try {
    const auth = getAuth(agentId);
    const projectId = getProjectId(agentId);
    if (!projectId) return { error: `Could not resolve GCP project for agent: ${agentId}` };
    const bq = google.bigquery({ version: "v2", auth });
    const meta = await bq.tables.get({ projectId, datasetId, tableId });
    const schema = (meta.data.schema?.fields || []).map(f => ({ name: f.name, type: f.type, mode: f.mode }));
    const preview = await bq.tabledata.list({ projectId, datasetId, tableId, maxResults: Math.min(maxResults, 100) });
    const sampleRows = (preview.data.rows || []).map(r => {
      const obj = {};
      schema.forEach((f, i) => { obj[f.name] = r.f[i]?.v ?? null; });
      return obj;
    });
    return { schema, sampleRows, numRows: meta.data.numRows, numBytes: meta.data.numBytes };
  } catch (e) {
    return { error: e.message, details: { code: e.code } };
  }
}

async function analyticsListAccounts(agentId) {
  try {
    const auth = getAuth(agentId);
    const admin = google.analyticsadmin({ version: "v1beta", auth });
    const acctRes = await admin.accounts.list();
    const accounts = [];
    for (const acct of (acctRes.data.accounts || [])) {
      const propRes = await admin.properties.list({ filter: `parent:${acct.name}` });
      accounts.push({
        accountId: acct.name,
        displayName: acct.displayName,
        properties: (propRes.data.properties || []).map(p => ({
          propertyId: p.name,
          displayName: p.displayName,
        })),
      });
    }
    return { accounts };
  } catch (e) {
    return { error: e.message, details: { code: e.code } };
  }
}

async function analyticsGetReport(params) {
  const { agentId, propertyId, startDate, endDate, metrics, dimensions } = params;
  if (!agentId) return { error: "agentId is required" };
  if (!propertyId) return { error: "propertyId is required (e.g. properties/123456789)" };
  if (!startDate || !endDate) return { error: "startDate and endDate are required (YYYY-MM-DD)" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return { error: "Dates must be YYYY-MM-DD format" };
  }
  const metricList = (metrics && metrics.length) ? metrics : ["sessions", "activeUsers", "eventCount"];
  const dimList = (dimensions && dimensions.length) ? dimensions : ["date"];
  try {
    const auth = getAuth(agentId);
    const data = google.analyticsdata({ version: "v1beta", auth });
    const propPath = propertyId.startsWith("properties/") ? propertyId : `properties/${propertyId}`;
    const res = await data.properties.runReport({
      property: propPath,
      requestBody: {
        dateRanges: [{ startDate, endDate }],
        metrics: metricList.map(m => ({ name: m })),
        dimensions: dimList.map(d => ({ name: d })),
        limit: 10000,
      },
    });
    const dimHeaders = (res.data.dimensionHeaders || []).map(h => h.name);
    const metricHeaders = (res.data.metricHeaders || []).map(h => h.name);
    const rows = (res.data.rows || []).map(r => {
      const obj = {};
      dimHeaders.forEach((h, i) => { obj[h] = r.dimensionValues[i]?.value; });
      metricHeaders.forEach((h, i) => { obj[h] = r.metricValues[i]?.value; });
      return obj;
    });
    const totals = {};
    if (res.data.totals && res.data.totals[0]) {
      metricHeaders.forEach((h, i) => { totals[h] = res.data.totals[0].metricValues[i]?.value; });
    }
    return { rows, totals, dimensionHeaders: dimHeaders, metricHeaders };
  } catch (e) {
    return { error: e.message, details: { code: e.code } };
  }
}

const GOOGLE_DATA_TOOL_DEFS = [
  {
    name: "bq_list_datasets",
    description: "List all BigQuery datasets in this agent's own GCP project.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Your agent ID (e.g. sijahtra, cransford)" },
      },
      required: ["agentId"],
    },
    handler: async (params) => bqListDatasets(params.agentId),
  },
  {
    name: "bq_run_query",
    description: "Run a read-only SQL query against this agent's own BigQuery project. DML/DDL rejected. Max 1000 rows.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Your agent ID" },
        sql: { type: "string", description: "SQL query (SELECT only)" },
        maxResults: { type: "number", description: "Max rows (default 500, cap 1000)" },
      },
      required: ["agentId", "sql"],
    },
    handler: async (params) => bqRunQuery(params),
  },
  {
    name: "bq_get_table",
    description: "Get schema, row count, and sample rows for a BigQuery table in this agent's own GCP project.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Your agent ID" },
        datasetId: { type: "string", description: "Dataset ID" },
        tableId: { type: "string", description: "Table ID" },
        maxResults: { type: "number", description: "Sample rows (default 50, cap 100)" },
      },
      required: ["agentId", "datasetId", "tableId"],
    },
    handler: async (params) => bqGetTable(params),
  },
  {
    name: "analytics_list_accounts",
    description: "List all GA4 accounts and properties accessible to this agent's own Google account.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Your agent ID" },
      },
      required: ["agentId"],
    },
    handler: async (params) => analyticsListAccounts(params.agentId),
  },
  {
    name: "analytics_get_report",
    description: "Run a GA4 Analytics report using this agent's own Google credentials. The GA4 property must have this agent's Gmail account as a Viewer or higher.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Your agent ID" },
        propertyId: { type: "string", description: "GA4 property ID (e.g. properties/123456789)" },
        startDate: { type: "string", description: "Start date YYYY-MM-DD" },
        endDate: { type: "string", description: "End date YYYY-MM-DD" },
        metrics: { type: "array", items: { type: "string" }, description: "Metrics (default: sessions, activeUsers, eventCount)" },
        dimensions: { type: "array", items: { type: "string" }, description: "Dimensions (default: date)" },
      },
      required: ["agentId", "propertyId", "startDate", "endDate"],
    },
    handler: async (params) => analyticsGetReport(params),
  },
];

module.exports = { GOOGLE_DATA_TOOL_DEFS };
