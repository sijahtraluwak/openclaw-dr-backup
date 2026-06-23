// googleAppPlatformTools.js — App Engine, Cloud Run Jobs, Cloud Functions v2, GKE extended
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

const APP_PLATFORM_TOOL_DEFS = [
  // ── App Engine ────────────────────────────────────────────
  {
    name: "appengine_get_app",
    description: "Get App Engine application details",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ae = google.appengine({ version: "v1", auth });
        const res = await ae.apps.get({ appsId: p });
        return { id: res.data.id, name: res.data.name, servingStatus: res.data.servingStatus, defaultHostname: res.data.defaultHostname, locationId: res.data.locationId, codeBucket: res.data.codeBucket, defaultBucket: res.data.defaultBucket };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "appengine_list_services",
    description: "List services (modules) in App Engine",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ae = google.appengine({ version: "v1", auth });
        const res = await ae.apps.services.list({ appsId: p });
        return { services: (res.data.services || []).map(s => ({ id: s.id, name: s.name, split: s.split })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "appengine_list_versions",
    description: "List versions of an App Engine service",
    input_schema: { type: "object", properties: { serviceId: { type: "string", description: "Service ID, default: default" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ae = google.appengine({ version: "v1", auth });
        const res = await ae.apps.services.versions.list({ appsId: p, servicesId: params.serviceId || "default", view: "BASIC" });
        return { versions: (res.data.versions || []).map(v => ({ id: v.id, servingStatus: v.servingStatus, runtime: v.runtime, createTime: v.createTime, createdBy: v.createdBy })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "appengine_list_instances",
    description: "List running instances of an App Engine version",
    input_schema: { type: "object", properties: { serviceId: { type: "string", description: "Service ID, default: default" }, versionId: { type: "string" } }, required: ["versionId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ae = google.appengine({ version: "v1", auth });
        const res = await ae.apps.services.versions.instances.list({ appsId: p, servicesId: params.serviceId || "default", versionsId: params.versionId });
        return { instances: (res.data.instances || []).map(i => ({ id: i.id, name: i.name, vmStatus: i.vmStatus, startTime: i.startTime, requests: i.requests })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "appengine_update_traffic_split",
    description: "Update traffic split between App Engine versions",
    input_schema: { type: "object", properties: { serviceId: { type: "string", description: "Service ID, default: default" }, allocations: { type: "object", description: "versionId -> traffic fraction (0.0-1.0), must sum to 1.0" } }, required: ["allocations"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ae = google.appengine({ version: "v1", auth });
        const res = await ae.apps.services.patch({ appsId: p, servicesId: params.serviceId || "default", updateMask: "split", requestBody: { split: { allocations: params.allocations, shardBy: "RANDOM" } } });
        return { operation: res.data.name, done: res.data.done };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Run Jobs ────────────────────────────────────────
  {
    name: "cloudrun_list_jobs",
    description: "List Cloud Run Jobs in a region",
    input_schema: { type: "object", properties: { region: { type: "string" } }, required: ["region"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const run = google.run({ version: "v2", auth });
        const res = await run.projects.locations.jobs.list({ parent: `projects/${p}/locations/${params.region}` });
        return { jobs: (res.data.jobs || []).map(j => ({ name: j.name, uid: j.uid, observedGeneration: j.observedGeneration, createTime: j.createTime, labels: j.labels })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cloudrun_get_job",
    description: "Get details of a Cloud Run Job",
    input_schema: { type: "object", properties: { jobName: { type: "string", description: "Full resource name: projects/{p}/locations/{loc}/jobs/{id}" } }, required: ["jobName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const run = google.run({ version: "v2", auth });
        const res = await run.projects.locations.jobs.get({ name: params.jobName });
        return { name: res.data.name, containers: res.data.template?.template?.containers?.map(c => ({ image: c.image, command: c.command, args: c.args, resources: c.resources })), createTime: res.data.createTime };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cloudrun_run_job",
    description: "Manually trigger execution of a Cloud Run Job",
    input_schema: { type: "object", properties: { jobName: { type: "string", description: "Full resource name: projects/{p}/locations/{loc}/jobs/{id}" } }, required: ["jobName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const run = google.run({ version: "v2", auth });
        const res = await run.projects.locations.jobs.run({ name: params.jobName, requestBody: {} });
        return { execution: res.data.name, done: res.data.done };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cloudrun_list_executions",
    description: "List executions (runs) of a Cloud Run Job",
    input_schema: { type: "object", properties: { jobName: { type: "string", description: "Full resource name of the job" } }, required: ["jobName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const run = google.run({ version: "v2", auth });
        const res = await run.projects.locations.jobs.executions.list({ parent: params.jobName });
        return { executions: (res.data.executions || []).map(e => ({ name: e.name, uid: e.uid, completionTime: e.completionTime, succeededCount: e.succeededCount, failedCount: e.failedCount })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Run (Services) Extended ─────────────────────────
  {
    name: "cloudrun_deploy_service",
    description: "Deploy or update a Cloud Run service with a container image",
    input_schema: { type: "object", properties: { region: { type: "string" }, serviceId: { type: "string" }, image: { type: "string", description: "Container image URL (e.g. gcr.io/project/app:tag)" }, minInstances: { type: "number" }, maxInstances: { type: "number" }, allowUnauthenticated: { type: "boolean" }, envVars: { type: "object", description: "Environment variables key/value map" } }, required: ["region", "serviceId", "image"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const run = google.run({ version: "v2", auth });
        const env = params.envVars ? Object.entries(params.envVars).map(([k, v]) => ({ name: k, value: v })) : [];
        const res = await run.projects.locations.services.patch({
          name: `projects/${p}/locations/${params.region}/services/${params.serviceId}`,
          updateMask: "template",
          requestBody: {
            template: {
              scaling: { minInstanceCount: params.minInstances || 0, maxInstanceCount: params.maxInstances || 10 },
              containers: [{ image: params.image, env }]
            }
          }
        });
        return { operation: res.data.name, done: res.data.done };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cloudrun_delete_service",
    description: "Delete a Cloud Run service",
    input_schema: { type: "object", properties: { region: { type: "string" }, serviceId: { type: "string" } }, required: ["region", "serviceId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const run = google.run({ version: "v2", auth });
        const res = await run.projects.locations.services.delete({ name: `projects/${p}/locations/${params.region}/services/${params.serviceId}` });
        return { operation: res.data.name, done: res.data.done };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Functions v2 ────────────────────────────────────
  {
    name: "cloudfunctions_v2_list",
    description: "List Cloud Functions v2 (2nd gen) in a region",
    input_schema: { type: "object", properties: { location: { type: "string", description: "Region, e.g. us-central1 (use - for all)" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const cf = google.cloudfunctions({ version: "v2", auth });
        const res = await cf.projects.locations.functions.list({ parent: `projects/${p}/locations/${params.location || "-"}` });
        return { functions: (res.data.functions || []).map(f => ({ name: f.name, state: f.state, updateTime: f.updateTime, environment: f.environment, url: f.serviceConfig?.uri })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cloudfunctions_v2_get",
    description: "Get details of a Cloud Functions v2 function",
    input_schema: { type: "object", properties: { functionName: { type: "string", description: "Full resource name" } }, required: ["functionName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const cf = google.cloudfunctions({ version: "v2", auth });
        const res = await cf.projects.locations.functions.get({ name: params.functionName });
        return { name: res.data.name, state: res.data.state, runtime: res.data.buildConfig?.runtime, entryPoint: res.data.buildConfig?.entryPoint, url: res.data.serviceConfig?.uri, memory: res.data.serviceConfig?.availableMemory, timeout: res.data.serviceConfig?.timeoutSeconds };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── GKE Extended ─────────────────────────────────────────
  {
    name: "gke_get_cluster",
    description: "Get details of a GKE cluster",
    input_schema: { type: "object", properties: { clusterName: { type: "string" }, location: { type: "string" } }, required: ["clusterName", "location"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const gke = google.container({ version: "v1", auth });
        const res = await gke.projects.locations.clusters.get({ name: `projects/${p}/locations/${params.location}/clusters/${params.clusterName}` });
        return { name: res.data.name, status: res.data.status, location: res.data.location, currentMasterVersion: res.data.currentMasterVersion, currentNodeVersion: res.data.currentNodeVersion, nodeCount: res.data.currentNodeCount, endpoint: res.data.endpoint, autopilot: res.data.autopilot?.enabled };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "gke_list_node_pools",
    description: "List node pools in a GKE cluster",
    input_schema: { type: "object", properties: { clusterName: { type: "string" }, location: { type: "string" } }, required: ["clusterName", "location"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const gke = google.container({ version: "v1", auth });
        const res = await gke.projects.locations.clusters.nodePools.list({ parent: `projects/${p}/locations/${params.location}/clusters/${params.clusterName}` });
        return { nodePools: (res.data.nodePools || []).map(np => ({ name: np.name, status: np.status, machineType: np.config?.machineType, diskSizeGb: np.config?.diskSizeGb, nodeCount: np.initialNodeCount, version: np.version })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "gke_list_operations",
    description: "List recent GKE cluster operations (upgrades, node pool resizes, etc.)",
    input_schema: { type: "object", properties: { location: { type: "string" } }, required: ["location"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const gke = google.container({ version: "v1", auth });
        const res = await gke.projects.locations.operations.list({ parent: `projects/${p}/locations/${params.location}` });
        return { operations: (res.data.operations || []).map(op => ({ name: op.name, operationType: op.operationType, status: op.status, startTime: op.startTime, endTime: op.endTime, statusMessage: op.statusMessage })) };
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { APP_PLATFORM_TOOL_DEFS };
