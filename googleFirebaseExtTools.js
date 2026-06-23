// googleFirebaseExtTools.js — Firebase Extended: Auth, Remote Config, Realtime Database, Hosting, Storage, Crashlytics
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
async function fbReq(auth, host, path, method, body) {
  const token = await auth.getAccessToken();
  return new Promise((resolve, reject) => {
    const bodyStr = body ? JSON.stringify(body) : undefined;
    const opts = { hostname: host, path, method, headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json", ...(bodyStr ? { "Content-Length": Buffer.byteLength(bodyStr) } : {}) } };
    const req = https.request(opts, (r) => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { resolve(JSON.parse(d)); } catch { resolve({ raw: d }); } }); });
    req.on("error", reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

const FIREBASE_EXT_TOOL_DEFS = [
  // ── Firebase Authentication ───────────────────────────────
  {
    name: "firebase_list_users",
    description: "List Firebase Authentication users",
    input_schema: { type: "object", properties: { maxResults: { type: "number" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const data = await fbReq(auth, "identitytoolkit.googleapis.com", `/v1/projects/${p}/accounts:query`, "POST", { maxResults: params.maxResults || 50 });
        return { users: (data.userInfo || []).map(u => ({ localId: u.localId, email: u.email, displayName: u.displayName, disabled: u.disabled, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firebase_get_user",
    description: "Get a Firebase Authentication user by email or UID",
    input_schema: { type: "object", properties: { email: { type: "string" }, uid: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const body = params.uid ? { localId: [params.uid] } : { email: [params.email] };
        const data = await fbReq(auth, "identitytoolkit.googleapis.com", `/v1/projects/${p}/accounts:lookup`, "POST", body);
        const u = (data.users || [])[0];
        if (!u) return { error: "User not found" };
        return { uid: u.localId, email: u.email, displayName: u.displayName, disabled: u.disabled, emailVerified: u.emailVerified, createdAt: u.createdAt };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firebase_disable_user",
    description: "Disable or enable a Firebase Authentication user",
    input_schema: { type: "object", properties: { uid: { type: "string" }, disabled: { type: "boolean" } }, required: ["uid", "disabled"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const data = await fbReq(auth, "identitytoolkit.googleapis.com", `/v1/projects/${p}/accounts:update`, "POST", { localId: params.uid, disableUser: params.disabled });
        return { uid: data.localId, disabled: data.disabled };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firebase_delete_user",
    description: "Delete a Firebase Authentication user",
    input_schema: { type: "object", properties: { uid: { type: "string" } }, required: ["uid"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        await fbReq(auth, "identitytoolkit.googleapis.com", `/v1/projects/${p}/accounts:delete`, "POST", { localId: params.uid });
        return { success: true, deleted: params.uid };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Firebase Remote Config ────────────────────────────────
  {
    name: "firebase_remoteconfig_get",
    description: "Get current Firebase Remote Config template",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const data = await fbReq(auth, "firebaseremoteconfig.googleapis.com", `/v1/projects/${p}/remoteConfig`, "GET", null);
        return { parameters: data.parameters, conditions: data.conditions?.map(c => ({ name: c.name, expression: c.expression })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firebase_remoteconfig_update",
    description: "Update a Firebase Remote Config parameter",
    input_schema: { type: "object", properties: { parameterKey: { type: "string" }, defaultValue: { type: "string" }, description: { type: "string" } }, required: ["parameterKey", "defaultValue"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const current = await fbReq(auth, "firebaseremoteconfig.googleapis.com", `/v1/projects/${p}/remoteConfig`, "GET", null);
        const parameters = current.parameters || {};
        parameters[params.parameterKey] = { defaultValue: { value: params.defaultValue }, description: params.description || "" };
        const token = await auth.getAccessToken();
        const data = await new Promise((resolve, reject) => {
          const body = JSON.stringify({ parameters, conditions: current.conditions || [] });
          const opts = { hostname: "firebaseremoteconfig.googleapis.com", path: `/v1/projects/${p}/remoteConfig`, method: "PUT", headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json", "If-Match": "*" } };
          const req = https.request(opts, (r) => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { resolve(JSON.parse(d)); } catch { resolve({ raw: d }); } }); });
          req.on("error", reject); req.write(body); req.end();
        });
        return { success: true, parameterKey: params.parameterKey, version: data.version };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Firebase Hosting ──────────────────────────────────────
  {
    name: "firebase_hosting_list_sites",
    description: "List Firebase Hosting sites in the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const fh = google.firebasehosting({ version: "v1beta1", auth });
        const res = await fh.projects.sites.list({ parent: `projects/${p}` });
        return { sites: (res.data.sites || []).map(s => ({ name: s.name, defaultUrl: s.defaultUrl, appId: s.appId, createTime: s.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firebase_hosting_list_releases",
    description: "List releases for a Firebase Hosting site",
    input_schema: { type: "object", properties: { siteName: { type: "string", description: "Site name (not full resource name — just the ID, e.g. my-app)" } }, required: ["siteName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const fh = google.firebasehosting({ version: "v1beta1", auth });
        const res = await fh.projects.sites.releases.list({ parent: `projects/${p}/sites/${params.siteName}` });
        return { releases: (res.data.releases || []).map(r => ({ name: r.name, releaseTime: r.releaseTime, type: r.type, releaseUser: r.releaseUser, message: r.message })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firebase_hosting_list_channels",
    description: "List preview channels for a Firebase Hosting site",
    input_schema: { type: "object", properties: { siteName: { type: "string" } }, required: ["siteName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const fh = google.firebasehosting({ version: "v1beta1", auth });
        const res = await fh.projects.sites.channels.list({ parent: `projects/${p}/sites/${params.siteName}` });
        return { channels: (res.data.channels || []).map(c => ({ name: c.name, url: c.url, expireTime: c.expireTime, retainedReleaseCount: c.retainedReleaseCount })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Firebase Realtime Database ────────────────────────────
  {
    name: "firebase_rtdb_get",
    description: "Read data from Firebase Realtime Database",
    input_schema: { type: "object", properties: { databaseUrl: { type: "string", description: "RTDB URL, e.g. https://my-project-default-rtdb.firebaseio.com" }, path: { type: "string", description: "Data path, e.g. /users/123" } }, required: ["databaseUrl", "path"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const token = await auth.getAccessToken();
        const url = new URL(params.databaseUrl);
        const data = await new Promise((resolve, reject) => {
          const opts = { hostname: url.hostname, path: `${params.path}.json`, method: "GET", headers: { Authorization: `Bearer ${token.token}` } };
          const req = https.request(opts, (r) => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { resolve(JSON.parse(d)); } catch { resolve({ raw: d }); } }); });
          req.on("error", reject); req.end();
        });
        return { path: params.path, data };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firebase_rtdb_set",
    description: "Write data to Firebase Realtime Database (PUT — replaces data at path)",
    input_schema: { type: "object", properties: { databaseUrl: { type: "string" }, path: { type: "string" }, data: { type: "object" } }, required: ["databaseUrl", "path", "data"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const token = await auth.getAccessToken();
        const url = new URL(params.databaseUrl);
        const body = JSON.stringify(params.data);
        const result = await new Promise((resolve, reject) => {
          const opts = { hostname: url.hostname, path: `${params.path}.json`, method: "PUT", headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } };
          const req = https.request(opts, (r) => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { resolve(JSON.parse(d)); } catch { resolve({ raw: d }); } }); });
          req.on("error", reject); req.write(body); req.end();
        });
        return { success: true, path: params.path, written: result };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firebase_rtdb_push",
    description: "Push data to Firebase Realtime Database (POST — creates new entry with auto ID)",
    input_schema: { type: "object", properties: { databaseUrl: { type: "string" }, path: { type: "string" }, data: { type: "object" } }, required: ["databaseUrl", "path", "data"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const token = await auth.getAccessToken();
        const url = new URL(params.databaseUrl);
        const body = JSON.stringify(params.data);
        const result = await new Promise((resolve, reject) => {
          const opts = { hostname: url.hostname, path: `${params.path}.json`, method: "POST", headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } };
          const req = https.request(opts, (r) => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { resolve(JSON.parse(d)); } catch { resolve({ raw: d }); } }); });
          req.on("error", reject); req.write(body); req.end();
        });
        return { success: true, path: params.path, name: result?.name };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "firebase_rtdb_delete",
    description: "Delete data at a path in Firebase Realtime Database",
    input_schema: { type: "object", properties: { databaseUrl: { type: "string" }, path: { type: "string" } }, required: ["databaseUrl", "path"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const token = await auth.getAccessToken();
        const url = new URL(params.databaseUrl);
        await new Promise((resolve, reject) => {
          const opts = { hostname: url.hostname, path: `${params.path}.json`, method: "DELETE", headers: { Authorization: `Bearer ${token.token}` } };
          const req = https.request(opts, (r) => { r.on("data", () => {}); r.on("end", resolve); });
          req.on("error", reject); req.end();
        });
        return { success: true, deleted: params.path };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Firebase App Check ────────────────────────────────────
  {
    name: "firebase_list_app_registrations",
    description: "List Firebase apps registered in the project (iOS, Android, Web)",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const fb = google.firebase({ version: "v1beta1", auth });
        const [ios, android, web] = await Promise.all([
          fb.projects.iosApps.list({ parent: `projects/${p}` }),
          fb.projects.androidApps.list({ parent: `projects/${p}` }),
          fb.projects.webApps.list({ parent: `projects/${p}` })
        ]);
        return {
          iosApps: (ios.data.apps || []).map(a => ({ appId: a.appId, displayName: a.displayName, bundleId: a.bundleId })),
          androidApps: (android.data.apps || []).map(a => ({ appId: a.appId, displayName: a.displayName, packageName: a.packageName })),
          webApps: (web.data.apps || []).map(a => ({ appId: a.appId, displayName: a.displayName }))
        };
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { FIREBASE_EXT_TOOL_DEFS };
