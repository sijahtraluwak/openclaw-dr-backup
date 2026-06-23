// googleDialogflowTools.js — Dialogflow CX (v3) and Dialogflow ES agents, flows, intents, sessions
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

const DIALOGFLOW_TOOL_DEFS = [
  // ── Dialogflow CX ─────────────────────────────────────────
  {
    name: "dfcx_list_agents",
    description: "List Dialogflow CX agents in a location",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const cx = google.dialogflow({ version: "v3", auth });
        const res = await cx.projects.locations.agents.list({ parent: `projects/${p}/locations/${params.location || "global"}` });
        return { agents: (res.data.agents || []).map(a => ({ name: a.name, displayName: a.displayName, defaultLanguageCode: a.defaultLanguageCode, timeZone: a.timeZone, startFlow: a.startFlow })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dfcx_list_flows",
    description: "List flows in a Dialogflow CX agent",
    input_schema: { type: "object", properties: { agentName: { type: "string", description: "Full agent resource name" } }, required: ["agentName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const cx = google.dialogflow({ version: "v3", auth });
        const res = await cx.projects.locations.agents.flows.list({ parent: params.agentName });
        return { flows: (res.data.flows || []).map(f => ({ name: f.name, displayName: f.displayName, description: f.description, nluSettings: f.nluSettings })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dfcx_list_intents",
    description: "List intents in a Dialogflow CX agent",
    input_schema: { type: "object", properties: { agentName: { type: "string" } }, required: ["agentName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const cx = google.dialogflow({ version: "v3", auth });
        const res = await cx.projects.locations.agents.intents.list({ parent: params.agentName });
        return { intents: (res.data.intents || []).map(i => ({ name: i.name, displayName: i.displayName, trainingPhrases: i.trainingPhrases?.length || 0, parameters: i.parameters?.length || 0 })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dfcx_detect_intent",
    description: "Send a text message to a Dialogflow CX agent and get the response",
    input_schema: { type: "object", properties: { agentName: { type: "string" }, text: { type: "string" }, sessionId: { type: "string", description: "Session ID (use a UUID). New session = new conversation." }, languageCode: { type: "string" } }, required: ["agentName", "text", "sessionId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const cx = google.dialogflow({ version: "v3", auth });
        const sessionName = `${params.agentName}/sessions/${params.sessionId}`;
        const res = await cx.projects.locations.agents.sessions.detectIntent({ session: sessionName, requestBody: { queryInput: { text: { text: params.text }, languageCode: params.languageCode || "en" } } });
        const qr = res.data.queryResult;
        return { match: { intent: qr?.match?.intent?.displayName, confidence: qr?.match?.confidence, event: qr?.match?.event }, responseMessages: qr?.responseMessages?.map(m => m.text?.text).filter(Boolean), currentPage: qr?.currentPage?.displayName };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dfcx_list_entity_types",
    description: "List entity types in a Dialogflow CX agent",
    input_schema: { type: "object", properties: { agentName: { type: "string" } }, required: ["agentName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const cx = google.dialogflow({ version: "v3", auth });
        const res = await cx.projects.locations.agents.entityTypes.list({ parent: params.agentName });
        return { entityTypes: (res.data.entityTypes || []).map(e => ({ name: e.name, displayName: e.displayName, kind: e.kind, entities: e.entities?.length || 0 })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dfcx_create_intent",
    description: "Create a new intent in a Dialogflow CX agent",
    input_schema: { type: "object", properties: { agentName: { type: "string" }, displayName: { type: "string" }, trainingPhrases: { type: "array", description: "Array of training phrase strings" } }, required: ["agentName", "displayName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const cx = google.dialogflow({ version: "v3", auth });
        const phrases = (params.trainingPhrases || []).map(p => ({ parts: [{ text: p }], repeatCount: 1 }));
        const res = await cx.projects.locations.agents.intents.create({ parent: params.agentName, requestBody: { displayName: params.displayName, trainingPhrases: phrases } });
        return { name: res.data.name, displayName: res.data.displayName };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dfcx_list_test_cases",
    description: "List test cases in a Dialogflow CX agent",
    input_schema: { type: "object", properties: { agentName: { type: "string" } }, required: ["agentName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const cx = google.dialogflow({ version: "v3", auth });
        const res = await cx.projects.locations.agents.testCases.list({ parent: params.agentName });
        return { testCases: (res.data.testCases || []).map(tc => ({ name: tc.name, displayName: tc.displayName, lastTestResult: tc.lastTestResult?.testResult, createTime: tc.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dfcx_run_test_case",
    description: "Run a test case in a Dialogflow CX agent",
    input_schema: { type: "object", properties: { testCaseName: { type: "string", description: "Full test case resource name" } }, required: ["testCaseName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const cx = google.dialogflow({ version: "v3", auth });
        const res = await cx.projects.locations.agents.testCases.run({ name: params.testCaseName, requestBody: {} });
        return { operation: res.data.name, done: res.data.done };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Dialogflow CX Environments ────────────────────────────
  {
    name: "dfcx_list_environments",
    description: "List environments in a Dialogflow CX agent",
    input_schema: { type: "object", properties: { agentName: { type: "string" } }, required: ["agentName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const cx = google.dialogflow({ version: "v3", auth });
        const res = await cx.projects.locations.agents.environments.list({ parent: params.agentName });
        return { environments: (res.data.environments || []).map(e => ({ name: e.name, displayName: e.displayName, description: e.description, updateTime: e.updateTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { DIALOGFLOW_TOOL_DEFS };
