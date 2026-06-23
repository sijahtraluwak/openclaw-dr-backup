// googleDataEngTools.js — Dataproc, Datastream, Dataplex, Dataform, Composer, BigQuery Extended, Analytics Hub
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

const DATA_ENG_TOOL_DEFS = [
  // ── Dataproc ──────────────────────────────────────────────
  {
    name: "dataproc_list_clusters",
    description: "List Dataproc clusters in a region",
    input_schema: { type: "object", properties: { region: { type: "string" } }, required: ["region"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dp = google.dataproc({ version: "v1", auth });
        const res = await dp.projects.regions.clusters.list({ projectId: p, region: params.region });
        return { clusters: (res.data.clusters || []).map(c => ({ clusterName: c.clusterName, status: c.status?.state, masterConfig: c.config?.masterConfig, workerConfig: c.config?.workerConfig, labels: c.labels })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dataproc_create_cluster",
    description: "Create a Dataproc cluster",
    input_schema: { type: "object", properties: { region: { type: "string" }, clusterName: { type: "string" }, machineType: { type: "string" }, numWorkers: { type: "number" }, imageVersion: { type: "string" } }, required: ["region", "clusterName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dp = google.dataproc({ version: "v1", auth });
        const res = await dp.projects.regions.clusters.create({ projectId: p, region: params.region, requestBody: { projectId: p, clusterName: params.clusterName, config: { masterConfig: { numInstances: 1, machineTypeUri: params.machineType || "n1-standard-4" }, workerConfig: { numInstances: params.numWorkers || 2, machineTypeUri: params.machineType || "n1-standard-4" }, softwareConfig: { imageVersion: params.imageVersion || "2.1" } } } });
        return { clusterName: res.data.clusterName, status: res.data.status?.state };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dataproc_delete_cluster",
    description: "Delete a Dataproc cluster",
    input_schema: { type: "object", properties: { region: { type: "string" }, clusterName: { type: "string" } }, required: ["region", "clusterName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dp = google.dataproc({ version: "v1", auth });
        const res = await dp.projects.regions.clusters.delete({ projectId: p, region: params.region, clusterName: params.clusterName });
        return { operation: res.data.name, done: res.data.done };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dataproc_list_jobs",
    description: "List Dataproc jobs in a region",
    input_schema: { type: "object", properties: { region: { type: "string" }, clusterName: { type: "string" }, stateFilter: { type: "string", enum: ["STATE_UNSPECIFIED", "ACTIVE", "NON_ACTIVE"] } }, required: ["region"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dp = google.dataproc({ version: "v1", auth });
        const res = await dp.projects.regions.jobs.list({ projectId: p, region: params.region, clusterName: params.clusterName, jobStateMatcher: params.stateFilter || "ALL" });
        return { jobs: (res.data.jobs || []).map(j => ({ reference: j.reference, status: j.status?.state, type: j.hadoopJob ? "HADOOP" : j.sparkJob ? "SPARK" : j.hiveJob ? "HIVE" : j.pysparkJob ? "PYSPARK" : "OTHER", submittedBy: j.placement?.clusterName })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dataproc_submit_spark_job",
    description: "Submit a Spark job to a Dataproc cluster",
    input_schema: { type: "object", properties: { region: { type: "string" }, clusterName: { type: "string" }, mainClass: { type: "string" }, jarFileUris: { type: "array" }, args: { type: "array" } }, required: ["region", "clusterName", "mainClass"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dp = google.dataproc({ version: "v1", auth });
        const res = await dp.projects.regions.jobs.submit({ projectId: p, region: params.region, requestBody: { job: { placement: { clusterName: params.clusterName }, sparkJob: { mainClass: params.mainClass, jarFileUris: params.jarFileUris || [], args: params.args || [] } } } });
        return { reference: res.data.reference, status: res.data.status?.state };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Datastream ────────────────────────────────────────────
  {
    name: "datastream_list_streams",
    description: "List Datastream replication streams",
    input_schema: { type: "object", properties: { location: { type: "string" } }, required: ["location"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ds = google.datastream({ version: "v1", auth });
        const res = await ds.projects.locations.streams.list({ parent: `projects/${p}/locations/${params.location}` });
        return { streams: (res.data.streams || []).map(s => ({ name: s.name, displayName: s.displayName, state: s.state, createTime: s.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "datastream_list_connection_profiles",
    description: "List Datastream connection profiles (source/destination configs)",
    input_schema: { type: "object", properties: { location: { type: "string" } }, required: ["location"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const ds = google.datastream({ version: "v1", auth });
        const res = await ds.projects.locations.connectionProfiles.list({ parent: `projects/${p}/locations/${params.location}` });
        return { profiles: (res.data.connectionProfiles || []).map(cp => ({ name: cp.name, displayName: cp.displayName, type: cp.mysqlProfile ? "MySQL" : cp.oracleProfile ? "Oracle" : cp.gcsProfile ? "GCS" : cp.bigqueryProfile ? "BigQuery" : "Other" })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Dataplex ──────────────────────────────────────────────
  {
    name: "dataplex_list_lakes",
    description: "List Dataplex data lakes",
    input_schema: { type: "object", properties: { location: { type: "string" } }, required: ["location"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dpx = google.dataplex({ version: "v1", auth });
        const res = await dpx.projects.locations.lakes.list({ parent: `projects/${p}/locations/${params.location}` });
        return { lakes: (res.data.lakes || []).map(l => ({ name: l.name, displayName: l.displayName, state: l.state, createTime: l.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dataplex_list_zones",
    description: "List zones in a Dataplex lake",
    input_schema: { type: "object", properties: { lakeName: { type: "string", description: "Full lake resource name" } }, required: ["lakeName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const dpx = google.dataplex({ version: "v1", auth });
        const res = await dpx.projects.locations.lakes.zones.list({ parent: params.lakeName });
        return { zones: (res.data.zones || []).map(z => ({ name: z.name, displayName: z.displayName, type: z.type, state: z.state })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dataplex_list_assets",
    description: "List assets in a Dataplex zone",
    input_schema: { type: "object", properties: { zoneName: { type: "string", description: "Full zone resource name" } }, required: ["zoneName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const dpx = google.dataplex({ version: "v1", auth });
        const res = await dpx.projects.locations.lakes.zones.assets.list({ parent: params.zoneName });
        return { assets: (res.data.assets || []).map(a => ({ name: a.name, displayName: a.displayName, resourceSpec: a.resourceSpec, state: a.state })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── BigQuery Extended ─────────────────────────────────────
  {
    name: "bq_list_tables",
    description: "List tables in a BigQuery dataset",
    input_schema: { type: "object", properties: { datasetId: { type: "string" } }, required: ["datasetId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const bq = google.bigquery({ version: "v2", auth });
        const res = await bq.tables.list({ projectId: p, datasetId: params.datasetId });
        return { tables: (res.data.tables || []).map(t => ({ tableId: t.tableReference?.tableId, type: t.type, creationTime: t.creationTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "bq_create_dataset",
    description: "Create a new BigQuery dataset",
    input_schema: { type: "object", properties: { datasetId: { type: "string" }, location: { type: "string" }, description: { type: "string" } }, required: ["datasetId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const bq = google.bigquery({ version: "v2", auth });
        const res = await bq.datasets.insert({ projectId: p, requestBody: { datasetReference: { projectId: p, datasetId: params.datasetId }, location: params.location || "US", description: params.description || "" } });
        return { datasetId: res.data.datasetReference?.datasetId, location: res.data.location };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "bq_delete_dataset",
    description: "Delete a BigQuery dataset",
    input_schema: { type: "object", properties: { datasetId: { type: "string" }, deleteContents: { type: "boolean" } }, required: ["datasetId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const bq = google.bigquery({ version: "v2", auth });
        await bq.datasets.delete({ projectId: p, datasetId: params.datasetId, deleteContents: params.deleteContents === true });
        return { success: true, deleted: params.datasetId };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "bq_create_table",
    description: "Create a BigQuery table with a schema",
    input_schema: { type: "object", properties: { datasetId: { type: "string" }, tableId: { type: "string" }, schema: { type: "array", description: "[{name, type, mode?}] e.g. [{name:'id',type:'STRING'},{name:'ts',type:'TIMESTAMP'}]" } }, required: ["datasetId", "tableId", "schema"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const bq = google.bigquery({ version: "v2", auth });
        const res = await bq.tables.insert({ projectId: p, datasetId: params.datasetId, requestBody: { tableReference: { projectId: p, datasetId: params.datasetId, tableId: params.tableId }, schema: { fields: params.schema } } });
        return { tableId: res.data.tableReference?.tableId, creationTime: res.data.creationTime };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "bq_insert_rows",
    description: "Insert rows into a BigQuery table (streaming insert)",
    input_schema: { type: "object", properties: { datasetId: { type: "string" }, tableId: { type: "string" }, rows: { type: "array", description: "Array of objects to insert" } }, required: ["datasetId", "tableId", "rows"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const bq = google.bigquery({ version: "v2", auth });
        const res = await bq.tabledata.insertAll({ projectId: p, datasetId: params.datasetId, tableId: params.tableId, requestBody: { rows: params.rows.map((r, i) => ({ insertId: String(i), json: r })) } });
        return { insertErrors: res.data.insertErrors || [], success: !res.data.insertErrors?.length };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud Composer ────────────────────────────────────────
  {
    name: "composer_list_environments",
    description: "List Cloud Composer (Apache Airflow) environments",
    input_schema: { type: "object", properties: { location: { type: "string", description: "Use - for all locations" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const composer = google.composer({ version: "v1", auth });
        const res = await composer.projects.locations.environments.list({ parent: `projects/${p}/locations/${params.location || "-"}` });
        return { environments: (res.data.environments || []).map(e => ({ name: e.name, state: e.state, createTime: e.createTime, airflowUri: e.config?.airflowUri, gkeCluster: e.config?.gkeCluster })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "composer_get_environment",
    description: "Get details of a Cloud Composer environment",
    input_schema: { type: "object", properties: { environmentName: { type: "string", description: "Full resource name" } }, required: ["environmentName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const composer = google.composer({ version: "v1", auth });
        const res = await composer.projects.locations.environments.get({ name: params.environmentName });
        return { name: res.data.name, state: res.data.state, airflowUri: res.data.config?.airflowUri, nodeCount: res.data.config?.nodeCount, softwareConfig: res.data.config?.softwareConfig };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Dataform ──────────────────────────────────────────────
  {
    name: "dataform_list_repositories",
    description: "List Dataform repositories",
    input_schema: { type: "object", properties: { location: { type: "string" } }, required: ["location"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const df = google.dataform({ version: "v1beta1", auth });
        const res = await df.projects.locations.repositories.list({ parent: `projects/${p}/locations/${params.location}` });
        return { repositories: (res.data.repositories || []).map(r => ({ name: r.name, createTime: r.createTime, gitRemoteSettings: r.gitRemoteSettings?.url })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dataform_list_workspaces",
    description: "List workspaces in a Dataform repository",
    input_schema: { type: "object", properties: { repositoryName: { type: "string", description: "Full repository resource name" } }, required: ["repositoryName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const df = google.dataform({ version: "v1beta1", auth });
        const res = await df.projects.locations.repositories.workspaces.list({ parent: params.repositoryName });
        return { workspaces: (res.data.workspaces || []).map(w => ({ name: w.name, createTime: w.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { DATA_ENG_TOOL_DEFS };
