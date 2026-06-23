// googleMgmtTools.js — Asset Inventory, Billing, Resource Manager, Cloud Support, Service Control, Deployment Manager
"use strict";
const { google } = require("googleapis");

function getAuth(agentId) {
  const gc = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
  return gc.oauth2Client;
}
function getProjectId(agentId) {
  try {
    const creds = JSON.parse(require("fs").readFileSync(`/root/rag/agents/${agentId}/google_auth/credentials.json`));
    return creds.installed?.project_id || creds.web?.project_id || "unknown";
  } catch { return "unknown"; }
}

const MGMT_TOOL_DEFS = [
  // ── Cloud Asset Inventory ─────────────────────────────────
  {
    name: "asset_search_resources",
    description: "Search all GCP resources across the project using Cloud Asset Inventory",
    input_schema: { type: "object", properties: { query: { type: "string", description: "Search query e.g. 'name:my-bucket'" }, assetTypes: { type: "array", description: "e.g. ['compute.googleapis.com/Instance','storage.googleapis.com/Bucket']" }, pageSize: { type: "number" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const asset = google.cloudasset({ version: "v1", auth });
        const res = await asset.searchAllResources({ scope: `projects/${p}`, query: params.query, assetTypes: params.assetTypes, pageSize: params.pageSize || 20 });
        return { results: (res.data.results || []).map(r => ({ name: r.name, assetType: r.assetType, displayName: r.displayName, description: r.description, location: r.location, labels: r.labels })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "asset_search_iam_policies",
    description: "Search IAM policies across the project",
    input_schema: { type: "object", properties: { query: { type: "string", description: "e.g. 'policy:roles/editor'" }, pageSize: { type: "number" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const asset = google.cloudasset({ version: "v1", auth });
        const res = await asset.searchAllIamPolicies({ scope: `projects/${p}`, query: params.query, pageSize: params.pageSize || 20 });
        return { results: (res.data.results || []).map(r => ({ resource: r.resource, assetType: r.assetType, policy: r.policy?.bindings })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "asset_batch_get",
    description: "Get asset metadata for specific resource names",
    input_schema: { type: "object", properties: { names: { type: "array", description: "Full resource names, e.g. ['//compute.googleapis.com/projects/p/zones/z/instances/i']" }, contentType: { type: "string", enum: ["RESOURCE", "IAM_POLICY", "ORG_POLICY"] } }, required: ["names"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const asset = google.cloudasset({ version: "v1", auth });
        const res = await asset.batchGetAssetsHistory({ parent: `projects/${p}`, assetNames: params.names, contentType: params.contentType || "RESOURCE", "readTimeWindow.endTime": new Date().toISOString() });
        return { assets: res.data.assets || [] };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Billing ─────────────────────────────────────────
  {
    name: "billing_list_accounts",
    description: "List Cloud Billing accounts accessible to this user",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const billing = google.cloudbilling({ version: "v1", auth });
        const res = await billing.billingAccounts.list();
        return { accounts: (res.data.billingAccounts || []).map(a => ({ name: a.name, displayName: a.displayName, open: a.open, masterBillingAccount: a.masterBillingAccount })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "billing_get_project_billing",
    description: "Get billing info for a project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const billing = google.cloudbilling({ version: "v1", auth });
        const res = await billing.projects.getBillingInfo({ name: `projects/${p}` });
        return { projectId: res.data.projectId, billingAccountName: res.data.billingAccountName, billingEnabled: res.data.billingEnabled };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "billing_list_budgets",
    description: "List Cloud Billing budgets for a billing account",
    input_schema: { type: "object", properties: { billingAccountId: { type: "string" } }, required: ["billingAccountId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const bb = google.billingbudgets({ version: "v1", auth });
        const res = await bb.billingAccounts.budgets.list({ parent: `billingAccounts/${params.billingAccountId}` });
        return { budgets: (res.data.budgets || []).map(b => ({ name: b.name, displayName: b.displayName, amount: b.amount?.specifiedAmount || b.amount?.lastPeriodAmount, thresholdRules: b.thresholdRules })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Resource Manager ──────────────────────────────────────
  {
    name: "resourcemanager_list_organizations",
    description: "List GCP organizations accessible to this user",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const rm = google.cloudresourcemanager({ version: "v3", auth });
        const res = await rm.organizations.search({ query: "" });
        return { organizations: (res.data.organizations || []).map(o => ({ name: o.name, displayName: o.displayName, state: o.state, createTime: o.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "resourcemanager_list_folders",
    description: "List folders in an organization or folder",
    input_schema: { type: "object", properties: { parent: { type: "string", description: "e.g. organizations/123456789 or folders/987654321" } }, required: ["parent"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const rm = google.cloudresourcemanager({ version: "v3", auth });
        const res = await rm.folders.list({ parent: params.parent });
        return { folders: (res.data.folders || []).map(f => ({ name: f.name, displayName: f.displayName, state: f.state, parent: f.parent })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "resourcemanager_search_projects",
    description: "Search GCP projects by query",
    input_schema: { type: "object", properties: { query: { type: "string", description: "e.g. 'labels.env=prod' or 'parent:folders/123'" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const rm = google.cloudresourcemanager({ version: "v3", auth });
        const res = await rm.projects.search({ query: params.query || "" });
        return { projects: (res.data.projects || []).map(p => ({ name: p.name, projectId: p.projectId, displayName: p.displayName, state: p.state, labels: p.labels })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Deployment Manager ──────────────────────────────
  {
    name: "deploymentmanager_list_deployments",
    description: "List Cloud Deployment Manager deployments",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dm = google.deploymentmanager({ version: "v2", auth });
        const res = await dm.deployments.list({ project: p });
        return { deployments: (res.data.deployments || []).map(d => ({ name: d.name, id: d.id, operation: d.operation?.status, insertTime: d.insertTime, updateTime: d.updateTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "deploymentmanager_get_deployment",
    description: "Get details of a Deployment Manager deployment",
    input_schema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dm = google.deploymentmanager({ version: "v2", auth });
        const res = await dm.deployments.get({ project: p, deployment: params.name });
        return { name: res.data.name, id: res.data.id, manifest: res.data.manifest, operation: res.data.operation, insertTime: res.data.insertTime };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "deploymentmanager_list_resources",
    description: "List resources in a Deployment Manager deployment",
    input_schema: { type: "object", properties: { deploymentName: { type: "string" } }, required: ["deploymentName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dm = google.deploymentmanager({ version: "v2", auth });
        const res = await dm.resources.list({ project: p, deployment: params.deploymentName });
        return { resources: (res.data.resources || []).map(r => ({ name: r.name, type: r.type, updateState: r.updateState })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Support ─────────────────────────────────────────
  {
    name: "support_list_cases",
    description: "List Google Cloud Support cases",
    input_schema: { type: "object", properties: { filter: { type: "string", description: "e.g. 'state=OPEN'" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const support = google.cloudsupport({ version: "v2", auth });
        const res = await support.cases.list({ parent: `projects/${p}`, filter: params.filter });
        return { cases: (res.data.cases || []).map(c => ({ name: c.name, displayName: c.displayName, state: c.state, severity: c.severity, createTime: c.createTime, updateTime: c.updateTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "support_get_case",
    description: "Get details of a Cloud Support case",
    input_schema: { type: "object", properties: { caseName: { type: "string", description: "Full case resource name" } }, required: ["caseName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const support = google.cloudsupport({ version: "v2", auth });
        const res = await support.cases.get({ name: params.caseName });
        return { name: res.data.name, displayName: res.data.displayName, description: res.data.description, state: res.data.state, severity: res.data.severity, createTime: res.data.createTime };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "support_create_case",
    description: "Create a new Google Cloud Support case",
    input_schema: { type: "object", properties: { displayName: { type: "string" }, description: { type: "string" }, severity: { type: "string", enum: ["S1", "S2", "S3", "S4"] } }, required: ["displayName", "description"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const support = google.cloudsupport({ version: "v2", auth });
        const res = await support.cases.create({ parent: `projects/${p}`, requestBody: { displayName: params.displayName, description: params.description, severity: params.severity || "S4" } });
        return { name: res.data.name, displayName: res.data.displayName, state: res.data.state, createTime: res.data.createTime };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Operations Suite (Error Reporting) ────────────────────
  {
    name: "errorreporting_list_events",
    description: "List error events from Cloud Error Reporting",
    input_schema: { type: "object", properties: { serviceFilter: { type: "string" }, pageSize: { type: "number" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const er = google.clouderrorreporting({ version: "v1beta1", auth });
        const filter = params.serviceFilter ? `serviceContext.service="${params.serviceFilter}"` : undefined;
        const res = await er.projects.events.list({ projectName: `projects/${p}`, filter, pageSize: params.pageSize || 20 });
        return { errorEvents: (res.data.errorEvents || []).map(e => ({ eventTime: e.eventTime, serviceContext: e.serviceContext, message: e.message?.substring(0, 200) })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "errorreporting_list_groups",
    description: "List error groups from Cloud Error Reporting",
    input_schema: { type: "object", properties: { pageSize: { type: "number" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const er = google.clouderrorreporting({ version: "v1beta1", auth });
        const res = await er.projects.groupStats.list({ projectName: `projects/${p}`, pageSize: params.pageSize || 20 });
        return { groups: (res.data.errorGroupStats || []).map(g => ({ group: g.group?.groupId, count: g.count, firstSeenTime: g.firstSeenTime, lastSeenTime: g.lastSeenTime, representative: g.representative?.message?.substring(0, 100) })) };
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { MGMT_TOOL_DEFS };
