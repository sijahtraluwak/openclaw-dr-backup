// googleOpsTools.js — Cloud Logging Extended, Monitoring Extended, Cloud Trace, Profiler, 
//                     Service Networking, Access Context Manager, Cloud Endpoints, Cloud Tasks Extended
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

const OPS_TOOL_DEFS = [
  // ── Cloud Logging Extended ────────────────────────────────
  {
    name: "logging_list_sinks",
    description: "List log sinks (exports) in the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const logging = google.logging({ version: "v2", auth });
        const res = await logging.projects.sinks.list({ parent: `projects/${p}` });
        return { sinks: (res.data.sinks || []).map(s => ({ name: s.name, destination: s.destination, filter: s.filter, writerIdentity: s.writerIdentity })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "logging_create_sink",
    description: "Create a log sink to export logs to BigQuery, GCS, or Pub/Sub",
    input_schema: { type: "object", properties: { name: { type: "string" }, destination: { type: "string", description: "e.g. bigquery.googleapis.com/projects/p/datasets/d OR storage.googleapis.com/bucket" }, filter: { type: "string", description: "Log filter, e.g. 'severity>=ERROR'" } }, required: ["name", "destination"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const logging = google.logging({ version: "v2", auth });
        const res = await logging.projects.sinks.create({ parent: `projects/${p}`, requestBody: { name: params.name, destination: params.destination, filter: params.filter || "" } });
        return { name: res.data.name, destination: res.data.destination, writerIdentity: res.data.writerIdentity };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "logging_list_metrics",
    description: "List log-based metrics in the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const logging = google.logging({ version: "v2", auth });
        const res = await logging.projects.metrics.list({ parent: `projects/${p}` });
        return { metrics: (res.data.metrics || []).map(m => ({ name: m.name, description: m.description, filter: m.filter, metricDescriptor: m.metricDescriptor?.type })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "logging_create_metric",
    description: "Create a log-based metric",
    input_schema: { type: "object", properties: { name: { type: "string" }, filter: { type: "string" }, description: { type: "string" } }, required: ["name", "filter"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const logging = google.logging({ version: "v2", auth });
        const res = await logging.projects.metrics.create({ parent: `projects/${p}`, requestBody: { name: params.name, filter: params.filter, description: params.description || "" } });
        return { name: res.data.name, filter: res.data.filter };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Monitoring Extended ──────────────────────────────
  {
    name: "monitoring_list_alert_policies",
    description: "List Cloud Monitoring alert policies",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const monitoring = google.monitoring({ version: "v3", auth });
        const res = await monitoring.projects.alertPolicies.list({ name: `projects/${p}` });
        return { alertPolicies: (res.data.alertPolicies || []).map(ap => ({ name: ap.name, displayName: ap.displayName, enabled: ap.enabled, conditions: ap.conditions?.length || 0, notificationChannels: ap.notificationChannels?.length || 0 })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "monitoring_list_notification_channels",
    description: "List Cloud Monitoring notification channels (email, Slack, PagerDuty, etc.)",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const monitoring = google.monitoring({ version: "v3", auth });
        const res = await monitoring.projects.notificationChannels.list({ name: `projects/${p}` });
        return { channels: (res.data.notificationChannels || []).map(c => ({ name: c.name, displayName: c.displayName, type: c.type, enabled: c.enabled, labels: c.labels })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "monitoring_list_uptime_checks",
    description: "List Cloud Monitoring uptime check configs",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const monitoring = google.monitoring({ version: "v3", auth });
        const res = await monitoring.projects.uptimeCheckConfigs.list({ parent: `projects/${p}` });
        return { uptimeChecks: (res.data.uptimeCheckConfigs || []).map(u => ({ name: u.name, displayName: u.displayName, period: u.period, timeout: u.timeout, httpCheck: u.httpCheck, monitoredResource: u.monitoredResource })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "monitoring_list_dashboards",
    description: "List Cloud Monitoring dashboards",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const monitoring = google.monitoring({ version: "v1", auth });
        const res = await monitoring.projects.dashboards.list({ parent: `projects/${p}` });
        return { dashboards: (res.data.dashboards || []).map(d => ({ name: d.name, displayName: d.displayName, etag: d.etag })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Trace ───────────────────────────────────────────
  {
    name: "trace_list_traces",
    description: "List Cloud Trace traces for the project",
    input_schema: { type: "object", properties: { filter: { type: "string", description: "e.g. 'latency:>1s'" }, pageSize: { type: "number" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const trace = google.cloudtrace({ version: "v2", auth });
        const res = await trace.projects.traces.list({ parent: `projects/${p}`, filter: params.filter, pageSize: params.pageSize || 20 });
        return { traces: (res.data.traces || []).map(t => ({ name: t.name, displayName: t.displayName?.value, startTime: t.startTime, endTime: t.endTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Tasks Extended ──────────────────────────────────
  {
    name: "cloud_tasks_get_queue",
    description: "Get details of a Cloud Tasks queue",
    input_schema: { type: "object", properties: { queueName: { type: "string", description: "Full queue resource name" } }, required: ["queueName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const ct = google.cloudtasks({ version: "v2", auth });
        const res = await ct.projects.locations.queues.get({ name: params.queueName });
        return { name: res.data.name, state: res.data.state, rateLimits: res.data.rateLimits, retryConfig: res.data.retryConfig };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cloud_tasks_purge_queue",
    description: "Purge (delete all pending tasks from) a Cloud Tasks queue",
    input_schema: { type: "object", properties: { queueName: { type: "string" } }, required: ["queueName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const ct = google.cloudtasks({ version: "v2", auth });
        const res = await ct.projects.locations.queues.purge({ name: params.queueName, requestBody: {} });
        return { name: res.data.name, state: res.data.state };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cloud_tasks_list_tasks",
    description: "List tasks in a Cloud Tasks queue",
    input_schema: { type: "object", properties: { queueName: { type: "string" }, pageSize: { type: "number" } }, required: ["queueName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const ct = google.cloudtasks({ version: "v2", auth });
        const res = await ct.projects.locations.queues.tasks.list({ parent: params.queueName, pageSize: params.pageSize || 20 });
        return { tasks: (res.data.tasks || []).map(t => ({ name: t.name, scheduleTime: t.scheduleTime, createTime: t.createTime, dispatchCount: t.dispatchCount, responseCount: t.responseCount, lastAttempt: t.lastAttempt })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Pub/Sub Extended ──────────────────────────────────────
  {
    name: "pubsub_create_topic",
    description: "Create a new Pub/Sub topic",
    input_schema: { type: "object", properties: { topicId: { type: "string" } }, required: ["topicId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ps = google.pubsub({ version: "v1", auth });
        const res = await ps.projects.topics.create({ name: `projects/${p}/topics/${params.topicId}`, requestBody: {} });
        return { name: res.data.name };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "pubsub_create_subscription",
    description: "Create a Pub/Sub subscription to a topic",
    input_schema: { type: "object", properties: { subscriptionId: { type: "string" }, topicId: { type: "string" }, ackDeadlineSeconds: { type: "number" } }, required: ["subscriptionId", "topicId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ps = google.pubsub({ version: "v1", auth });
        const res = await ps.projects.subscriptions.create({ name: `projects/${p}/subscriptions/${params.subscriptionId}`, requestBody: { topic: `projects/${p}/topics/${params.topicId}`, ackDeadlineSeconds: params.ackDeadlineSeconds || 60 } });
        return { name: res.data.name, topic: res.data.topic, ackDeadlineSeconds: res.data.ackDeadlineSeconds };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "pubsub_delete_topic",
    description: "Delete a Pub/Sub topic",
    input_schema: { type: "object", properties: { topicId: { type: "string" } }, required: ["topicId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ps = google.pubsub({ version: "v1", auth });
        await ps.projects.topics.delete({ topic: `projects/${p}/topics/${params.topicId}` });
        return { success: true, deleted: params.topicId };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "pubsub_acknowledge",
    description: "Acknowledge Pub/Sub messages (prevent redelivery)",
    input_schema: { type: "object", properties: { subscriptionId: { type: "string" }, ackIds: { type: "array", description: "Ack IDs from a pull response" } }, required: ["subscriptionId", "ackIds"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ps = google.pubsub({ version: "v1", auth });
        await ps.projects.subscriptions.acknowledge({ subscription: `projects/${p}/subscriptions/${params.subscriptionId}`, requestBody: { ackIds: params.ackIds } });
        return { success: true, acknowledged: params.ackIds.length };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Scheduler Extended ──────────────────────────────
  {
    name: "scheduler_create_job",
    description: "Create a Cloud Scheduler job (cron-based HTTP trigger)",
    input_schema: { type: "object", properties: { jobId: { type: "string" }, schedule: { type: "string", description: "Cron expression, e.g. '0 9 * * 1'" }, timeZone: { type: "string" }, uri: { type: "string" }, httpMethod: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] }, body: { type: "string" }, location: { type: "string" } }, required: ["jobId", "schedule", "uri"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const sched = google.cloudscheduler({ version: "v1", auth });
        const res = await sched.projects.locations.jobs.create({ parent: `projects/${p}/locations/${params.location || "us-central1"}`, requestBody: { name: `projects/${p}/locations/${params.location || "us-central1"}/jobs/${params.jobId}`, schedule: params.schedule, timeZone: params.timeZone || "UTC", httpTarget: { uri: params.uri, httpMethod: params.httpMethod || "POST", ...(params.body ? { body: Buffer.from(params.body).toString("base64") } : {}) } } });
        return { name: res.data.name, schedule: res.data.schedule, state: res.data.state };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "scheduler_delete_job",
    description: "Delete a Cloud Scheduler job",
    input_schema: { type: "object", properties: { jobName: { type: "string", description: "Full job resource name" } }, required: ["jobName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const sched = google.cloudscheduler({ version: "v1", auth });
        await sched.projects.locations.jobs.delete({ name: params.jobName });
        return { success: true, deleted: params.jobName };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "scheduler_pause_job",
    description: "Pause a Cloud Scheduler job (stop it from running on schedule)",
    input_schema: { type: "object", properties: { jobName: { type: "string" } }, required: ["jobName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const sched = google.cloudscheduler({ version: "v1", auth });
        const res = await sched.projects.locations.jobs.pause({ name: params.jobName, requestBody: {} });
        return { name: res.data.name, state: res.data.state };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "scheduler_resume_job",
    description: "Resume a paused Cloud Scheduler job",
    input_schema: { type: "object", properties: { jobName: { type: "string" } }, required: ["jobName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const sched = google.cloudscheduler({ version: "v1", auth });
        const res = await sched.projects.locations.jobs.resume({ name: params.jobName, requestBody: {} });
        return { name: res.data.name, state: res.data.state };
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { OPS_TOOL_DEFS };
