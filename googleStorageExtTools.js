// googleStorageExtTools.js — Bigtable, Spanner, Memorystore, Filestore, GCS Extended, AlloyDB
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

const STORAGE_EXT_TOOL_DEFS = [
  // ── Cloud Bigtable ────────────────────────────────────────
  {
    name: "bigtable_list_instances",
    description: "List Cloud Bigtable instances in the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const bt = google.bigtableadmin({ version: "v2", auth });
        const res = await bt.projects.instances.list({ parent: `projects/${p}` });
        return { instances: (res.data.instances || []).map(i => ({ name: i.name, displayName: i.displayName, state: i.state, type: i.type })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "bigtable_list_clusters",
    description: "List clusters in a Bigtable instance",
    input_schema: { type: "object", properties: { instanceId: { type: "string" } }, required: ["instanceId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const bt = google.bigtableadmin({ version: "v2", auth });
        const res = await bt.projects.instances.clusters.list({ parent: `projects/${p}/instances/${params.instanceId}` });
        return { clusters: (res.data.clusters || []).map(c => ({ name: c.name, location: c.location, state: c.state, serveNodes: c.serveNodes, storageType: c.defaultStorageType })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "bigtable_list_tables",
    description: "List tables in a Bigtable instance",
    input_schema: { type: "object", properties: { instanceId: { type: "string" } }, required: ["instanceId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const bt = google.bigtableadmin({ version: "v2", auth });
        const res = await bt.projects.instances.tables.list({ parent: `projects/${p}/instances/${params.instanceId}`, view: "SCHEMA_VIEW" });
        return { tables: (res.data.tables || []).map(t => ({ name: t.name, columnFamilies: Object.keys(t.columnFamilies || {}) })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "bigtable_create_table",
    description: "Create a new Bigtable table",
    input_schema: { type: "object", properties: { instanceId: { type: "string" }, tableId: { type: "string" }, columnFamilies: { type: "array", description: "Array of column family names" } }, required: ["instanceId", "tableId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const bt = google.bigtableadmin({ version: "v2", auth });
        const families = {};
        (params.columnFamilies || ["cf1"]).forEach(f => { families[f] = {}; });
        const res = await bt.projects.instances.tables.create({ parent: `projects/${p}/instances/${params.instanceId}`, requestBody: { tableId: params.tableId, table: { columnFamilies: families } } });
        return { name: res.data.name };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Spanner ─────────────────────────────────────────
  {
    name: "spanner_list_instances",
    description: "List Cloud Spanner instances in the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const spanner = google.spanner({ version: "v1", auth });
        const res = await spanner.projects.instances.list({ parent: `projects/${p}` });
        return { instances: (res.data.instances || []).map(i => ({ name: i.name, config: i.config, displayName: i.displayName, nodeCount: i.nodeCount, state: i.state })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "spanner_list_databases",
    description: "List databases in a Spanner instance",
    input_schema: { type: "object", properties: { instanceId: { type: "string" } }, required: ["instanceId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const spanner = google.spanner({ version: "v1", auth });
        const res = await spanner.projects.instances.databases.list({ parent: `projects/${p}/instances/${params.instanceId}` });
        return { databases: (res.data.databases || []).map(d => ({ name: d.name, state: d.state, createTime: d.createTime, versionRetentionPeriod: d.versionRetentionPeriod })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "spanner_execute_sql",
    description: "Execute a SQL query against a Spanner database",
    input_schema: { type: "object", properties: { instanceId: { type: "string" }, databaseId: { type: "string" }, sql: { type: "string" } }, required: ["instanceId", "databaseId", "sql"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const spanner = google.spanner({ version: "v1", auth });
        const res = await spanner.projects.instances.databases.sessions.create({ database: `projects/${p}/instances/${params.instanceId}/databases/${params.databaseId}`, requestBody: {} });
        const sessionName = res.data.name;
        const qres = await spanner.projects.instances.databases.sessions.executeSql({ session: sessionName, requestBody: { sql: params.sql } });
        await spanner.projects.instances.databases.sessions.delete({ name: sessionName });
        return { columns: (qres.data.metadata?.rowType?.fields || []).map(f => f.name), rows: qres.data.rows || [] };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "spanner_create_database",
    description: "Create a new Spanner database",
    input_schema: { type: "object", properties: { instanceId: { type: "string" }, databaseId: { type: "string" }, ddlStatements: { type: "array", description: "CREATE TABLE DDL statements" } }, required: ["instanceId", "databaseId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const spanner = google.spanner({ version: "v1", auth });
        const res = await spanner.projects.instances.databases.create({ parent: `projects/${p}/instances/${params.instanceId}`, requestBody: { createStatement: `CREATE DATABASE \`${params.databaseId}\``, extraStatements: params.ddlStatements || [] } });
        return { operation: res.data.name, done: res.data.done };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Memorystore (Redis) ─────────────────────────────
  {
    name: "memorystore_list_instances",
    description: "List Memorystore Redis instances",
    input_schema: { type: "object", properties: { location: { type: "string", description: "Location (e.g. us-central1 or -)" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const redis = google.redis({ version: "v1", auth });
        const res = await redis.projects.locations.instances.list({ parent: `projects/${p}/locations/${params.location || "-"}` });
        return { instances: (res.data.instances || []).map(i => ({ name: i.name, displayName: i.displayName, state: i.state, tier: i.tier, memorySizeGb: i.memorySizeGb, host: i.host, port: i.port, redisVersion: i.redisVersion })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "memorystore_create_instance",
    description: "Create a Memorystore Redis instance",
    input_schema: { type: "object", properties: { location: { type: "string" }, instanceId: { type: "string" }, memorySizeGb: { type: "number" }, tier: { type: "string", enum: ["BASIC", "STANDARD_HA"] }, redisVersion: { type: "string" } }, required: ["location", "instanceId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const redis = google.redis({ version: "v1", auth });
        const res = await redis.projects.locations.instances.create({ parent: `projects/${p}/locations/${params.location}`, instanceId: params.instanceId, requestBody: { memorySizeGb: params.memorySizeGb || 1, tier: params.tier || "BASIC", redisVersion: params.redisVersion || "REDIS_7_0" } });
        return { operation: res.data.name, done: res.data.done };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "memorystore_get_instance",
    description: "Get details of a Memorystore Redis instance",
    input_schema: { type: "object", properties: { location: { type: "string" }, instanceId: { type: "string" } }, required: ["location", "instanceId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const redis = google.redis({ version: "v1", auth });
        const res = await redis.projects.locations.instances.get({ name: `projects/${p}/locations/${params.location}/instances/${params.instanceId}` });
        return { instance: { name: res.data.name, state: res.data.state, host: res.data.host, port: res.data.port, memorySizeGb: res.data.memorySizeGb, tier: res.data.tier, redisVersion: res.data.redisVersion, currentLocationId: res.data.currentLocationId } };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Filestore ───────────────────────────────────────
  {
    name: "filestore_list_instances",
    description: "List Cloud Filestore (NFS) instances",
    input_schema: { type: "object", properties: { location: { type: "string", description: "Location (use - for all)" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const filestore = google.file({ version: "v1", auth });
        const res = await filestore.projects.locations.instances.list({ parent: `projects/${p}/locations/${params.location || "-"}` });
        return { instances: (res.data.instances || []).map(i => ({ name: i.name, state: i.state, tier: i.tier, fileShares: i.fileShares, networks: i.networks?.map(n => ({ ipAddresses: n.ipAddresses })) })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "filestore_create_instance",
    description: "Create a Cloud Filestore instance",
    input_schema: { type: "object", properties: { location: { type: "string" }, instanceId: { type: "string" }, tier: { type: "string", enum: ["BASIC_HDD", "BASIC_SSD", "ENTERPRISE"] }, capacityGb: { type: "number" }, shareName: { type: "string" }, network: { type: "string" } }, required: ["location", "instanceId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const filestore = google.file({ version: "v1", auth });
        const res = await filestore.projects.locations.instances.create({ parent: `projects/${p}/locations/${params.location}`, instanceId: params.instanceId, requestBody: { tier: params.tier || "BASIC_HDD", fileShares: [{ name: params.shareName || "vol1", capacityGb: params.capacityGb || 1024 }], networks: [{ network: params.network || "default", modes: ["MODE_IPV4"] }] } });
        return { operation: res.data.name, done: res.data.done };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Storage Extended ─────────────────────────────────
  {
    name: "gcs_create_bucket",
    description: "Create a new Cloud Storage bucket",
    input_schema: { type: "object", properties: { bucketName: { type: "string" }, location: { type: "string" }, storageClass: { type: "string", enum: ["STANDARD", "NEARLINE", "COLDLINE", "ARCHIVE"] }, uniformBucketAccess: { type: "boolean" } }, required: ["bucketName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const storage = google.storage({ version: "v1", auth });
        const res = await storage.buckets.insert({ project: p, requestBody: { name: params.bucketName, location: params.location || "US", storageClass: params.storageClass || "STANDARD", iamConfiguration: { uniformBucketLevelAccess: { enabled: params.uniformBucketAccess !== false } } } });
        return { bucket: res.data.name, location: res.data.location, storageClass: res.data.storageClass };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "gcs_delete_bucket",
    description: "Delete a Cloud Storage bucket (must be empty)",
    input_schema: { type: "object", properties: { bucketName: { type: "string" } }, required: ["bucketName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const storage = google.storage({ version: "v1", auth });
        await storage.buckets.delete({ bucket: params.bucketName });
        return { success: true, deleted: params.bucketName };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "gcs_upload_object",
    description: "Upload text content as an object to Cloud Storage",
    input_schema: { type: "object", properties: { bucketName: { type: "string" }, objectName: { type: "string" }, content: { type: "string" }, contentType: { type: "string" } }, required: ["bucketName", "objectName", "content"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const storage = google.storage({ version: "v1", auth });
        const { Readable } = require("stream");
        const stream = Readable.from([params.content]);
        const res = await storage.objects.insert({ bucket: params.bucketName, name: params.objectName, media: { mimeType: params.contentType || "text/plain", body: stream } });
        return { name: res.data.name, bucket: res.data.bucket, size: res.data.size, contentType: res.data.contentType };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "gcs_download_object",
    description: "Download (read) an object from Cloud Storage as text",
    input_schema: { type: "object", properties: { bucketName: { type: "string" }, objectName: { type: "string" } }, required: ["bucketName", "objectName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const storage = google.storage({ version: "v1", auth });
        const res = await storage.objects.get({ bucket: params.bucketName, object: params.objectName, alt: "media" }, { responseType: "text" });
        return { content: res.data, length: (res.data || "").length };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "gcs_delete_object",
    description: "Delete an object from a Cloud Storage bucket",
    input_schema: { type: "object", properties: { bucketName: { type: "string" }, objectName: { type: "string" } }, required: ["bucketName", "objectName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const storage = google.storage({ version: "v1", auth });
        await storage.objects.delete({ bucket: params.bucketName, object: params.objectName });
        return { success: true, deleted: `${params.bucketName}/${params.objectName}` };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "gcs_copy_object",
    description: "Copy an object within or across Cloud Storage buckets",
    input_schema: { type: "object", properties: { srcBucket: { type: "string" }, srcObject: { type: "string" }, destBucket: { type: "string" }, destObject: { type: "string" } }, required: ["srcBucket", "srcObject", "destBucket", "destObject"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const storage = google.storage({ version: "v1", auth });
        const res = await storage.objects.copy({ sourceBucket: params.srcBucket, sourceObject: params.srcObject, destinationBucket: params.destBucket, destinationObject: params.destObject, requestBody: {} });
        return { name: res.data.name, bucket: res.data.bucket };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "gcs_get_object_metadata",
    description: "Get metadata for a Cloud Storage object",
    input_schema: { type: "object", properties: { bucketName: { type: "string" }, objectName: { type: "string" } }, required: ["bucketName", "objectName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const storage = google.storage({ version: "v1", auth });
        const res = await storage.objects.get({ bucket: params.bucketName, object: params.objectName });
        return { name: res.data.name, size: res.data.size, contentType: res.data.contentType, updated: res.data.updated, md5Hash: res.data.md5Hash, crc32c: res.data.crc32c };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "gcs_set_bucket_iam",
    description: "Set IAM policy on a Cloud Storage bucket (grant/revoke access)",
    input_schema: { type: "object", properties: { bucketName: { type: "string" }, role: { type: "string", description: "e.g. roles/storage.objectViewer" }, members: { type: "array", description: "e.g. ['user:foo@example.com', 'serviceAccount:sa@project.iam.gserviceaccount.com']" } }, required: ["bucketName", "role", "members"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const storage = google.storage({ version: "v1", auth });
        const current = await storage.buckets.getIamPolicy({ bucket: params.bucketName });
        const policy = current.data;
        const existing = policy.bindings || [];
        const binding = existing.find(b => b.role === params.role);
        if (binding) { binding.members = [...new Set([...(binding.members || []), ...params.members])]; }
        else { existing.push({ role: params.role, members: params.members }); }
        policy.bindings = existing;
        await storage.buckets.setIamPolicy({ bucket: params.bucketName, requestBody: policy });
        return { success: true, bucket: params.bucketName, role: params.role, members: params.members };
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { STORAGE_EXT_TOOL_DEFS };
