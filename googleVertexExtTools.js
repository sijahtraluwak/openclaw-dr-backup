// googleVertexExtTools.js — Vertex AI Extended: Datasets, Pipelines, Models, Endpoints, Feature Store, Search, AutoML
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
async function aiplatformRequest(auth, path, method, body) {
  const token = await auth.getAccessToken();
  return new Promise((resolve, reject) => {
    const opts = { hostname: "us-central1-aiplatform.googleapis.com", path, method, headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json" } };
    const req = https.request(opts, (res) => {
      let data = "";
      res.on("data", d => data += d);
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch { resolve({ raw: data }); } });
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

const VERTEX_EXT_TOOL_DEFS = [
  // ── Vertex AI Datasets ────────────────────────────────────
  {
    name: "vertex_list_datasets",
    description: "List Vertex AI datasets in a location",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const data = await aiplatformRequest(auth, `/v1/projects/${p}/locations/${loc}/datasets`, "GET", null);
        return { datasets: (data.datasets || []).map(d => ({ name: d.name, displayName: d.displayName, metadataSchemaUri: d.metadataSchemaUri, createTime: d.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "vertex_create_dataset",
    description: "Create a Vertex AI dataset",
    input_schema: { type: "object", properties: { displayName: { type: "string" }, metadataSchemaUri: { type: "string", description: "e.g. gs://google-cloud-aiplatform/schema/dataset/metadata/image_1.0.0.yaml" }, location: { type: "string" } }, required: ["displayName", "metadataSchemaUri"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const data = await aiplatformRequest(auth, `/v1/projects/${p}/locations/${loc}/datasets`, "POST", { displayName: params.displayName, metadataSchemaUri: params.metadataSchemaUri });
        return { operation: data.name, done: data.done };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Vertex AI Models ──────────────────────────────────────
  {
    name: "vertex_list_models",
    description: "List trained models in Vertex AI Model Registry",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const data = await aiplatformRequest(auth, `/v1/projects/${p}/locations/${loc}/models`, "GET", null);
        return { models: (data.models || []).map(m => ({ name: m.name, displayName: m.displayName, trainingPipeline: m.trainingPipeline, createTime: m.createTime, updateTime: m.updateTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "vertex_get_model",
    description: "Get details of a Vertex AI model",
    input_schema: { type: "object", properties: { modelName: { type: "string", description: "Full model resource name" } }, required: ["modelName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const parts = params.modelName.match(/projects\/([^/]+)\/locations\/([^/]+)\/models\/.+/);
        if (!parts) return { error: "Invalid modelName format" };
        const data = await aiplatformRequest(auth, `/v1/${params.modelName}`, "GET", null);
        return { name: data.name, displayName: data.displayName, containerSpec: data.containerSpec, artifactUri: data.artifactUri, deployedModels: data.deployedModels?.length || 0 };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Vertex AI Endpoints ───────────────────────────────────
  {
    name: "vertex_list_endpoints",
    description: "List Vertex AI model endpoints",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const data = await aiplatformRequest(auth, `/v1/projects/${p}/locations/${loc}/endpoints`, "GET", null);
        return { endpoints: (data.endpoints || []).map(e => ({ name: e.name, displayName: e.displayName, deployedModels: e.deployedModels?.map(dm => ({ id: dm.id, model: dm.model, trafficSplit: dm.trafficSplit })), createTime: e.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "vertex_predict",
    description: "Run online prediction on a Vertex AI endpoint",
    input_schema: { type: "object", properties: { endpointName: { type: "string", description: "Full endpoint resource name" }, instances: { type: "array", description: "Array of prediction input instances" } }, required: ["endpointName", "instances"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const data = await aiplatformRequest(auth, `/v1/${params.endpointName}:predict`, "POST", { instances: params.instances });
        return { predictions: data.predictions, deployedModelId: data.deployedModelId, modelVersionId: data.modelVersionId };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Vertex AI Training Pipelines ──────────────────────────
  {
    name: "vertex_list_training_pipelines",
    description: "List Vertex AI training pipelines",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const data = await aiplatformRequest(auth, `/v1/projects/${p}/locations/${loc}/trainingPipelines`, "GET", null);
        return { pipelines: (data.trainingPipelines || []).map(tp => ({ name: tp.name, displayName: tp.displayName, state: tp.state, createTime: tp.createTime, endTime: tp.endTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Vertex AI Pipelines (Kubeflow) ─────────────────────────
  {
    name: "vertex_list_pipeline_jobs",
    description: "List Vertex AI Pipeline jobs (Kubeflow Pipelines)",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const data = await aiplatformRequest(auth, `/v1/projects/${p}/locations/${loc}/pipelineJobs`, "GET", null);
        return { jobs: (data.pipelineJobs || []).map(j => ({ name: j.name, displayName: j.displayName, state: j.state, createTime: j.createTime, endTime: j.endTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Vertex AI Feature Store ───────────────────────────────
  {
    name: "vertex_list_feature_stores",
    description: "List Vertex AI Feature Stores",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const data = await aiplatformRequest(auth, `/v1/projects/${p}/locations/${loc}/featurestores`, "GET", null);
        return { featureStores: (data.featurestores || []).map(fs => ({ name: fs.name, onlineServingConfig: fs.onlineServingConfig, state: fs.state, createTime: fs.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "vertex_list_entity_types",
    description: "List entity types in a Vertex AI Feature Store",
    input_schema: { type: "object", properties: { featureStoreName: { type: "string" } }, required: ["featureStoreName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const data = await aiplatformRequest(auth, `/v1/${params.featureStoreName}/entityTypes`, "GET", null);
        return { entityTypes: (data.entityTypes || []).map(et => ({ name: et.name, description: et.description, createTime: et.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Vertex AI Search (Discovery Engine) ───────────────────
  {
    name: "vertex_search_query",
    description: "Query a Vertex AI Search (Discovery Engine) app",
    input_schema: { type: "object", properties: { dataStoreId: { type: "string" }, query: { type: "string" }, pageSize: { type: "number" }, location: { type: "string" } }, required: ["dataStoreId", "query"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const token = await auth.getAccessToken();
        const loc = params.location || "global";
        const servingConfig = `projects/${p}/locations/${loc}/dataStores/${params.dataStoreId}/servingConfigs/default_search`;
        const res = await new Promise((resolve, reject) => {
          const body = JSON.stringify({ query: params.query, pageSize: params.pageSize || 10 });
          const opts = { hostname: `discoveryengine.googleapis.com`, path: `/v1/${servingConfig}:search`, method: "POST", headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } };
          const req = https.request(opts, (r) => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { resolve(JSON.parse(d)); } catch { resolve({ raw: d }); } }); });
          req.on("error", reject); req.write(body); req.end();
        });
        return { results: (res.results || []).map(r => ({ id: r.id, document: r.document?.structData || r.document?.jsonData })), totalSize: res.totalSize };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "vertex_list_data_stores",
    description: "List Vertex AI Search data stores",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const token = await auth.getAccessToken();
        const loc = params.location || "global";
        const res = await new Promise((resolve, reject) => {
          const opts = { hostname: "discoveryengine.googleapis.com", path: `/v1/projects/${p}/locations/${loc}/dataStores`, method: "GET", headers: { Authorization: `Bearer ${token.token}` } };
          const req = https.request(opts, (r) => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { resolve(JSON.parse(d)); } catch { resolve({ raw: d }); } }); });
          req.on("error", reject); req.end();
        });
        return { dataStores: (res.dataStores || []).map(ds => ({ name: ds.name, displayName: ds.displayName, industryVertical: ds.industryVertical, createTime: ds.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Vertex AI Batch Predictions ───────────────────────────
  {
    name: "vertex_list_batch_predictions",
    description: "List Vertex AI batch prediction jobs",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const data = await aiplatformRequest(auth, `/v1/projects/${p}/locations/${loc}/batchPredictionJobs`, "GET", null);
        return { jobs: (data.batchPredictionJobs || []).map(j => ({ name: j.name, displayName: j.displayName, state: j.state, model: j.model, createTime: j.createTime, endTime: j.endTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Model Garden / Available Models ───────────────────────
  {
    name: "vertex_list_publisher_models",
    description: "List available publisher models in Vertex AI Model Garden",
    input_schema: { type: "object", properties: { filter: { type: "string", description: "e.g. 'publisher_name=google'" }, location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const loc = params.location || "us-central1";
        const query = params.filter ? `?filter=${encodeURIComponent(params.filter)}&pageSize=20` : "?pageSize=20";
        const data = await aiplatformRequest(auth, `/v1/projects/${p}/locations/${loc}/publishers/-/models${query}`, "GET", null);
        return { models: (data.publisherModels || []).map(m => ({ name: m.name, versionId: m.versionId, openSourceCategory: m.openSourceCategory })) };
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { VERTEX_EXT_TOOL_DEFS };
