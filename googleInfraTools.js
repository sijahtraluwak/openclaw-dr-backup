// googleInfraTools.js — Infrastructure & Platform Google API tools
// Compute Engine, Cloud SQL, Cloud Deploy, Cloud Build, Pub/Sub, Cloud Tasks,
// Dataflow, Datastream, IAM, Networking, Security, Logging, Monitoring
"use strict";

const { google } = require("googleapis");
const https = require("https");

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

const INFRA_TOOL_DEFS = [
  // ── Compute Engine ─────────────────────────────────────────
  {
    name: "compute_list_instances",
    description: "List all Compute Engine VM instances in the project",
    input_schema: { type: "object", properties: { zone: { type: "string", description: "Zone (e.g. us-central1-a). Leave empty for all zones." } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        if (params.zone) {
          const res = await compute.instances.list({ project: projectId, zone: params.zone });
          return { instances: (res.data.items || []).map(i => ({ name: i.name, status: i.status, zone: i.zone, machineType: i.machineType })) };
        }
        const res = await compute.instances.aggregatedList({ project: projectId });
        const all = [];
        for (const [zone, data] of Object.entries(res.data.items || {})) {
          (data.instances || []).forEach(i => all.push({ name: i.name, status: i.status, zone, machineType: i.machineType }));
        }
        return { instances: all };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "compute_create_instance",
    description: "Create a new Compute Engine VM instance",
    input_schema: { type: "object", properties: { name: { type: "string" }, zone: { type: "string" }, machineType: { type: "string", description: "e.g. e2-micro" }, imageProject: { type: "string", description: "e.g. debian-cloud" }, imageFamily: { type: "string", description: "e.g. debian-11" } }, required: ["name", "zone", "machineType"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.instances.insert({ project: projectId, zone: params.zone, requestBody: {
          name: params.name, machineType: `zones/${params.zone}/machineTypes/${params.machineType}`,
          disks: [{ initializeParams: { sourceImage: `projects/${params.imageProject || "debian-cloud"}/global/images/family/${params.imageFamily || "debian-11"}` }, boot: true, autoDelete: true }],
          networkInterfaces: [{ network: "global/networks/default", accessConfigs: [{ type: "ONE_TO_ONE_NAT", name: "External NAT" }] }],
        }});
        return { success: true, operation: res.data.name };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "compute_delete_instance",
    description: "Delete a Compute Engine VM instance",
    input_schema: { type: "object", properties: { name: { type: "string" }, zone: { type: "string" } }, required: ["name", "zone"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.instances.delete({ project: projectId, zone: params.zone, instance: params.name });
        return { success: true, operation: res.data.name };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "compute_start_instance",
    description: "Start a stopped VM instance",
    input_schema: { type: "object", properties: { name: { type: "string" }, zone: { type: "string" } }, required: ["name", "zone"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.instances.start({ project: projectId, zone: params.zone, instance: params.name });
        return { success: true, operation: res.data.name };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "compute_stop_instance",
    description: "Stop a running VM instance",
    input_schema: { type: "object", properties: { name: { type: "string" }, zone: { type: "string" } }, required: ["name", "zone"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.instances.stop({ project: projectId, zone: params.zone, instance: params.name });
        return { success: true, operation: res.data.name };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Cloud SQL ──────────────────────────────────────────────
  {
    name: "cloudsql_list_instances",
    description: "List Cloud SQL database instances",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const sqladmin = google.sqladmin({ version: "v1", auth });
        const res = await sqladmin.instances.list({ project: projectId });
        return { instances: (res.data.items || []).map(i => ({ name: i.name, state: i.state, databaseVersion: i.databaseVersion, region: i.region })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cloudsql_list_databases",
    description: "List databases in a Cloud SQL instance",
    input_schema: { type: "object", properties: { instance: { type: "string" } }, required: ["instance"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const sqladmin = google.sqladmin({ version: "v1", auth });
        const res = await sqladmin.databases.list({ project: projectId, instance: params.instance });
        return { databases: (res.data.items || []).map(d => ({ name: d.name, charset: d.charset, collation: d.collation })) };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Cloud Build ────────────────────────────────────────────
  {
    name: "cloudbuild_list_builds",
    description: "List Cloud Build builds",
    input_schema: { type: "object", properties: { pageSize: { type: "number" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const cb = google.cloudbuild({ version: "v1", auth });
        const res = await cb.projects.builds.list({ projectId, pageSize: params.pageSize || 10 });
        return { builds: (res.data.builds || []).map(b => ({ id: b.id, status: b.status, startTime: b.startTime, finishTime: b.finishTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cloudbuild_trigger_build",
    description: "Trigger a Cloud Build from a build config",
    input_schema: { type: "object", properties: { repoName: { type: "string" }, branchName: { type: "string" }, steps: { type: "array", description: "Build steps array" } }, required: ["steps"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const cb = google.cloudbuild({ version: "v1", auth });
        const res = await cb.projects.builds.create({ projectId, requestBody: { steps: params.steps, source: params.repoName ? { repoSource: { repoName: params.repoName, branchName: params.branchName || "main" } } : undefined } });
        return { success: true, buildId: res.data.metadata?.build?.id, status: res.data.metadata?.build?.status };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Cloud Pub/Sub ──────────────────────────────────────────
  {
    name: "pubsub_list_topics",
    description: "List Pub/Sub topics",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const pubsub = google.pubsub({ version: "v1", auth });
        const res = await pubsub.projects.topics.list({ project: `projects/${projectId}` });
        return { topics: (res.data.topics || []).map(t => t.name) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "pubsub_publish",
    description: "Publish a message to a Pub/Sub topic",
    input_schema: { type: "object", properties: { topic: { type: "string" }, message: { type: "string" }, attributes: { type: "object" } }, required: ["topic", "message"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const pubsub = google.pubsub({ version: "v1", auth });
        const res = await pubsub.projects.topics.publish({ topic: `projects/${projectId}/topics/${params.topic}`, requestBody: { messages: [{ data: Buffer.from(params.message).toString("base64"), attributes: params.attributes || {} }] } });
        return { success: true, messageIds: res.data.messageIds };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "pubsub_list_subscriptions",
    description: "List Pub/Sub subscriptions",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const pubsub = google.pubsub({ version: "v1", auth });
        const res = await pubsub.projects.subscriptions.list({ project: `projects/${projectId}` });
        return { subscriptions: (res.data.subscriptions || []).map(s => ({ name: s.name, topic: s.topic })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "pubsub_pull",
    description: "Pull messages from a Pub/Sub subscription",
    input_schema: { type: "object", properties: { subscription: { type: "string" }, maxMessages: { type: "number" } }, required: ["subscription"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const pubsub = google.pubsub({ version: "v1", auth });
        const res = await pubsub.projects.subscriptions.pull({ subscription: `projects/${projectId}/subscriptions/${params.subscription}`, requestBody: { maxMessages: params.maxMessages || 10 } });
        return { messages: (res.data.receivedMessages || []).map(m => ({ ackId: m.ackId, data: Buffer.from(m.message.data, "base64").toString(), attributes: m.message.attributes, publishTime: m.message.publishTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Cloud Tasks ────────────────────────────────────────────
  {
    name: "cloud_tasks_list_queues",
    description: "List Cloud Tasks queues",
    input_schema: { type: "object", properties: { location: { type: "string", description: "e.g. us-central1" } }, required: ["location"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const ct = google.cloudtasks({ version: "v2", auth });
        const res = await ct.projects.locations.queues.list({ parent: `projects/${projectId}/locations/${params.location}` });
        return { queues: (res.data.queues || []).map(q => ({ name: q.name, state: q.state })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cloud_tasks_create_task",
    description: "Create a task in a Cloud Tasks queue",
    input_schema: { type: "object", properties: { queue: { type: "string", description: "Full queue name" }, url: { type: "string" }, method: { type: "string" }, body: { type: "string" }, scheduleTime: { type: "string" } }, required: ["queue", "url"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const ct = google.cloudtasks({ version: "v2", auth });
        const task = { httpRequest: { url: params.url, httpMethod: params.method || "POST", body: params.body ? Buffer.from(params.body).toString("base64") : undefined } };
        if (params.scheduleTime) task.scheduleTime = params.scheduleTime;
        const res = await ct.projects.locations.queues.tasks.create({ parent: params.queue, requestBody: { task } });
        return { success: true, taskName: res.data.name };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Cloud Logging ──────────────────────────────────────────
  {
    name: "logging_list_entries",
    description: "List Cloud Logging log entries with optional filter",
    input_schema: { type: "object", properties: { filter: { type: "string", description: "Logging filter expression" }, pageSize: { type: "number" }, orderBy: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const logging = google.logging({ version: "v2", auth });
        const res = await logging.entries.list({ requestBody: { resourceNames: [`projects/${projectId}`], filter: params.filter || "", pageSize: params.pageSize || 20, orderBy: params.orderBy || "timestamp desc" } });
        return { entries: (res.data.entries || []).slice(0, 50).map(e => ({ timestamp: e.timestamp, severity: e.severity, logName: e.logName, textPayload: e.textPayload, jsonPayload: e.jsonPayload })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "logging_write_entry",
    description: "Write a log entry to Cloud Logging",
    input_schema: { type: "object", properties: { logName: { type: "string" }, severity: { type: "string" }, message: { type: "string" }, labels: { type: "object" } }, required: ["logName", "message"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const logging = google.logging({ version: "v2", auth });
        const res = await logging.entries.write({ requestBody: { logName: `projects/${projectId}/logs/${params.logName}`, entries: [{ severity: params.severity || "INFO", textPayload: params.message, labels: params.labels || {} }], resource: { type: "global" } } });
        return { success: true };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Cloud Monitoring ───────────────────────────────────────
  {
    name: "monitoring_list_metrics",
    description: "List Cloud Monitoring metric descriptors",
    input_schema: { type: "object", properties: { filter: { type: "string" }, pageSize: { type: "number" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const monitoring = google.monitoring({ version: "v3", auth });
        const res = await monitoring.projects.metricDescriptors.list({ name: `projects/${projectId}`, filter: params.filter || "", pageSize: params.pageSize || 20 });
        return { metrics: (res.data.metricDescriptors || []).map(m => ({ type: m.type, description: m.description, metricKind: m.metricKind })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "monitoring_query_timeseries",
    description: "Query Cloud Monitoring time series data",
    input_schema: { type: "object", properties: { filter: { type: "string", description: "Monitoring filter" }, interval_minutes: { type: "number", description: "Minutes of data to fetch (default 60)" } }, required: ["filter"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const monitoring = google.monitoring({ version: "v3", auth });
        const now = new Date(); const start = new Date(now.getTime() - (params.interval_minutes || 60) * 60000);
        const res = await monitoring.projects.timeSeries.list({ name: `projects/${projectId}`, filter: params.filter, "interval.startTime": start.toISOString(), "interval.endTime": now.toISOString() });
        return { timeSeries: (res.data.timeSeries || []).map(ts => ({ metric: ts.metric, points: (ts.points || []).slice(0, 10) })) };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── IAM ────────────────────────────────────────────────────
  {
    name: "iam_list_service_accounts",
    description: "List IAM service accounts in the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const iam = google.iam({ version: "v1", auth });
        const res = await iam.projects.serviceAccounts.list({ name: `projects/${projectId}` });
        return { accounts: (res.data.accounts || []).map(a => ({ email: a.email, displayName: a.displayName, disabled: a.disabled })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "iam_get_policy",
    description: "Get the IAM policy for the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const crm = google.cloudresourcemanager({ version: "v1", auth });
        const res = await crm.projects.getIamPolicy({ resource: projectId, requestBody: {} });
        return { bindings: (res.data.bindings || []).map(b => ({ role: b.role, members: b.members })) };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Cloud Resource Manager ─────────────────────────────────
  {
    name: "crm_list_projects",
    description: "List Google Cloud projects accessible to the authenticated account",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const crm = google.cloudresourcemanager({ version: "v1", auth });
        const res = await crm.projects.list();
        return { projects: (res.data.projects || []).map(p => ({ projectId: p.projectId, name: p.name, state: p.lifecycleState })) };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Cloud Deploy ───────────────────────────────────────────
  {
    name: "clouddeploy_list_pipelines",
    description: "List Cloud Deploy delivery pipelines",
    input_schema: { type: "object", properties: { location: { type: "string" } }, required: ["location"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const cd = google.clouddeploy({ version: "v1", auth });
        const res = await cd.projects.locations.deliveryPipelines.list({ parent: `projects/${projectId}/locations/${params.location}` });
        return { pipelines: (res.data.deliveryPipelines || []).map(p => ({ name: p.name, uid: p.uid })) };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Artifact Registry ──────────────────────────────────────
  {
    name: "artifact_list_repos",
    description: "List Artifact Registry repositories",
    input_schema: { type: "object", properties: { location: { type: "string" } }, required: ["location"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const ar = google.artifactregistry({ version: "v1", auth });
        const res = await ar.projects.locations.repositories.list({ parent: `projects/${projectId}/locations/${params.location}` });
        return { repositories: (res.data.repositories || []).map(r => ({ name: r.name, format: r.format })) };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Recommender ────────────────────────────────────────────
  {
    name: "recommender_list",
    description: "List recommendations for a project (cost, security, performance)",
    input_schema: { type: "object", properties: { location: { type: "string" }, recommenderType: { type: "string", description: "e.g. google.compute.instance.MachineTypeRecommender" } }, required: ["location", "recommenderType"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const recommender = google.recommender({ version: "v1", auth });
        const res = await recommender.projects.locations.recommenders.recommendations.list({ parent: `projects/${projectId}/locations/${params.location}/recommenders/${params.recommenderType}` });
        return { recommendations: (res.data.recommendations || []).map(r => ({ name: r.name, description: r.description, priority: r.priority, state: r.stateInfo?.state })) };
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Cloud Workflows ──
  {
    name: "workflows_list",
    description: "List Cloud Workflows in a project region",
    input_schema: { type: "object", properties: { location: { type: "string", description: "Region e.g. us-central1, or - for all" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const loc = params.location || "-";
        const wf = google.workflows({ version: "v1", auth });
        const res = await wf.projects.locations.workflows.list({ parent: `projects/${projectId}/locations/${loc}` });
        return { workflows: (res.data.workflows || []).map(w => ({ name: w.name, state: w.state, updateTime: w.updateTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "workflows_execute",
    description: "Execute a Cloud Workflow — returns execution name/ID for polling",
    input_schema: { type: "object", properties: { workflowId: { type: "string", description: "Workflow name (last segment of resource path)" }, location: { type: "string" }, argument: { type: "string", description: "JSON string argument passed to the workflow" } }, required: ["workflowId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const wfe = google.workflowexecutions({ version: "v1", auth });
        const res = await wfe.projects.locations.workflows.executions.create({
          parent: `projects/${projectId}/locations/${loc}/workflows/${params.workflowId}`,
          requestBody: { argument: params.argument || "{}" }
        });
        return res.data;
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "workflows_get_execution",
    description: "Get the status and result of a Cloud Workflow execution",
    input_schema: { type: "object", properties: { workflowId: { type: "string" }, executionId: { type: "string" }, location: { type: "string" } }, required: ["workflowId", "executionId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const wfe = google.workflowexecutions({ version: "v1", auth });
        const res = await wfe.projects.locations.workflows.executions.get({
          name: `projects/${projectId}/locations/${loc}/workflows/${params.workflowId}/executions/${params.executionId}`
        });
        return res.data;
      } catch (e) { return { error: e.message }; }
    },
  },

  // ── Cloud CDN ──
  {
    name: "cdn_list_backends",
    description: "List backend services that have Cloud CDN enabled",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.backendServices.aggregatedList({ project: projectId });
        const items = res.data.items || {};
        const cdnBackends = [];
        for (const [scope, data] of Object.entries(items)) {
          if (data.backendServices) {
            data.backendServices.filter(b => b.enableCDN).forEach(b =>
              cdnBackends.push({ name: b.name, scope, fingerprint: b.fingerprint, protocol: b.protocol })
            );
          }
        }
        return { cdnEnabledBackends: cdnBackends, total: cdnBackends.length };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cdn_invalidate_cache",
    description: "Invalidate Cloud CDN cache entries for a URL map",
    input_schema: { type: "object", properties: { urlMap: { type: "string", description: "URL map resource name" }, host: { type: "string", description: "Host header to match e.g. example.com" }, path: { type: "string", description: "Path pattern to invalidate e.g. /images/*" } }, required: ["urlMap", "path"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const projectId = getProjectId(agentId);
        const compute = google.compute({ version: "v1", auth });
        const res = await compute.urlMaps.invalidateCache({
          project: projectId,
          urlMap: params.urlMap,
          requestBody: { host: params.host || "", path: params.path }
        });
        return res.data;
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { INFRA_TOOL_DEFS };
