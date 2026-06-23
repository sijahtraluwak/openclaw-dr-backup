// googleSecurityTools.js — Cloud KMS, DLP, Security Command Center, Identity Platform, Certificate Authority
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

const SECURITY_TOOL_DEFS = [
  // ── Cloud KMS ─────────────────────────────────────────────
  {
    name: "kms_list_key_rings",
    description: "List Cloud KMS key rings in a location",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const kms = google.cloudkms({ version: "v1", auth });
        const res = await kms.projects.locations.keyRings.list({ parent: `projects/${p}/locations/${params.location || "global"}` });
        return { keyRings: (res.data.keyRings || []).map(kr => ({ name: kr.name, createTime: kr.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "kms_list_crypto_keys",
    description: "List cryptographic keys in a KMS key ring",
    input_schema: { type: "object", properties: { keyRingName: { type: "string", description: "Full resource name: projects/{p}/locations/{loc}/keyRings/{ring}" } }, required: ["keyRingName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const kms = google.cloudkms({ version: "v1", auth });
        const res = await kms.projects.locations.keyRings.cryptoKeys.list({ parent: params.keyRingName });
        return { cryptoKeys: (res.data.cryptoKeys || []).map(k => ({ name: k.name, purpose: k.purpose, primary: k.primary?.state, createTime: k.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "kms_create_key_ring",
    description: "Create a KMS key ring",
    input_schema: { type: "object", properties: { location: { type: "string" }, keyRingId: { type: "string" } }, required: ["location", "keyRingId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const kms = google.cloudkms({ version: "v1", auth });
        const res = await kms.projects.locations.keyRings.create({ parent: `projects/${p}/locations/${params.location}`, keyRingId: params.keyRingId, requestBody: {} });
        return { name: res.data.name, createTime: res.data.createTime };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "kms_create_crypto_key",
    description: "Create a cryptographic key in a KMS key ring",
    input_schema: { type: "object", properties: { keyRingName: { type: "string" }, cryptoKeyId: { type: "string" }, purpose: { type: "string", enum: ["ENCRYPT_DECRYPT", "ASYMMETRIC_SIGN", "ASYMMETRIC_DECRYPT"] }, algorithm: { type: "string" } }, required: ["keyRingName", "cryptoKeyId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const kms = google.cloudkms({ version: "v1", auth });
        const res = await kms.projects.locations.keyRings.cryptoKeys.create({ parent: params.keyRingName, cryptoKeyId: params.cryptoKeyId, requestBody: { purpose: params.purpose || "ENCRYPT_DECRYPT", versionTemplate: { algorithm: params.algorithm || "GOOGLE_SYMMETRIC_ENCRYPTION" } } });
        return { name: res.data.name, purpose: res.data.purpose, createTime: res.data.createTime };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "kms_encrypt",
    description: "Encrypt plaintext using a Cloud KMS symmetric key",
    input_schema: { type: "object", properties: { cryptoKeyName: { type: "string", description: "Full key resource name" }, plaintext: { type: "string", description: "Text to encrypt (will be base64 encoded)" } }, required: ["cryptoKeyName", "plaintext"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const kms = google.cloudkms({ version: "v1", auth });
        const b64 = Buffer.from(params.plaintext).toString("base64");
        const res = await kms.projects.locations.keyRings.cryptoKeys.encrypt({ name: params.cryptoKeyName, requestBody: { plaintext: b64 } });
        return { ciphertext: res.data.ciphertext, keyVersionName: res.data.name };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "kms_decrypt",
    description: "Decrypt ciphertext using a Cloud KMS symmetric key",
    input_schema: { type: "object", properties: { cryptoKeyName: { type: "string" }, ciphertext: { type: "string", description: "Base64-encoded ciphertext" } }, required: ["cryptoKeyName", "ciphertext"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const kms = google.cloudkms({ version: "v1", auth });
        const res = await kms.projects.locations.keyRings.cryptoKeys.decrypt({ name: params.cryptoKeyName, requestBody: { ciphertext: params.ciphertext } });
        return { plaintext: Buffer.from(res.data.plaintext, "base64").toString("utf8") };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Cloud DLP (Sensitive Data Protection) ─────────────────
  {
    name: "dlp_inspect_text",
    description: "Scan text for sensitive data (PII, credentials, etc.) using Cloud DLP",
    input_schema: { type: "object", properties: { text: { type: "string" }, infoTypes: { type: "array", description: "Info type names to detect, e.g. ['EMAIL_ADDRESS','PHONE_NUMBER','CREDIT_CARD_NUMBER']. Empty = all." }, minLikelihood: { type: "string", enum: ["POSSIBLE", "LIKELY", "VERY_LIKELY"] } }, required: ["text"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dlp = google.dlp({ version: "v2", auth });
        const infoTypes = (params.infoTypes || ["EMAIL_ADDRESS", "PHONE_NUMBER", "CREDIT_CARD_NUMBER", "US_SOCIAL_SECURITY_NUMBER", "IBAN_CODE", "PERSON_NAME"]).map(n => ({ name: n }));
        const res = await dlp.projects.content.inspect({ parent: `projects/${p}`, requestBody: { item: { value: params.text }, inspectConfig: { infoTypes, minLikelihood: params.minLikelihood || "LIKELY", includeQuote: true } } });
        const findings = (res.data.result?.findings || []).map(f => ({ infoType: f.infoType?.name, likelihood: f.likelihood, quote: f.quote }));
        return { findingsCount: findings.length, findings };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dlp_deidentify_text",
    description: "Remove or mask sensitive data from text using Cloud DLP",
    input_schema: { type: "object", properties: { text: { type: "string" }, infoTypes: { type: "array", description: "Info types to redact. Default: common PII." }, maskChar: { type: "string" } }, required: ["text"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dlp = google.dlp({ version: "v2", auth });
        const infoTypes = (params.infoTypes || ["EMAIL_ADDRESS", "PHONE_NUMBER", "CREDIT_CARD_NUMBER"]).map(n => ({ name: n }));
        const res = await dlp.projects.content.deidentify({ parent: `projects/${p}`, requestBody: { item: { value: params.text }, inspectConfig: { infoTypes }, deidentifyConfig: { infoTypeTransformations: { transformations: [{ primitiveTransformation: { characterMaskConfig: { maskingCharacter: params.maskChar || "*" } } }] } } } });
        return { deidentifiedText: res.data.item?.value, findings: res.data.overview?.transformationSummaries?.length || 0 };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "dlp_list_inspect_templates",
    description: "List DLP inspect templates in the project",
    input_schema: { type: "object", properties: {} },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const dlp = google.dlp({ version: "v2", auth });
        const res = await dlp.projects.inspectTemplates.list({ parent: `projects/${p}` });
        return { templates: (res.data.inspectTemplates || []).map(t => ({ name: t.name, displayName: t.displayName, description: t.description, createTime: t.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Security Command Center ───────────────────────────────
  {
    name: "scc_list_findings",
    description: "List Security Command Center findings for the project",
    input_schema: { type: "object", properties: { filter: { type: "string", description: "e.g. 'state=ACTIVE AND severity=CRITICAL'" }, maxResults: { type: "number" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const scc = google.securitycenter({ version: "v1", auth });
        const res = await scc.projects.sources.findings.list({ parent: `projects/${p}/sources/-`, filter: params.filter, pageSize: params.maxResults || 20 });
        return { findings: (res.data.listFindingsResults || []).map(r => r.finding).map(f => ({ name: f.name, category: f.category, severity: f.severity, state: f.state, resourceName: f.resourceName, createTime: f.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "scc_list_assets",
    description: "List assets in Security Command Center (resources like VMs, buckets, etc.)",
    input_schema: { type: "object", properties: { filter: { type: "string" }, maxResults: { type: "number" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const scc = google.securitycenter({ version: "v1", auth });
        const res = await scc.projects.assets.list({ parent: `projects/${p}`, filter: params.filter, pageSize: params.maxResults || 20 });
        return { assets: (res.data.listAssetsResults || []).map(r => ({ name: r.asset?.name, displayName: r.asset?.displayName, resourceType: r.asset?.resourceProperties?.resourceType, createTime: r.asset?.createTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Secret Manager Extended ───────────────────────────────
  {
    name: "secretmanager_create_secret",
    description: "Create a new secret in Secret Manager",
    input_schema: { type: "object", properties: { secretId: { type: "string" }, labels: { type: "object" } }, required: ["secretId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const sm = google.secretmanager({ version: "v1", auth });
        const res = await sm.projects.secrets.create({ parent: `projects/${p}`, secretId: params.secretId, requestBody: { replication: { automatic: {} }, labels: params.labels || {} } });
        return { name: res.data.name, createTime: res.data.createTime };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "secretmanager_add_version",
    description: "Add a new version (value) to an existing Secret Manager secret",
    input_schema: { type: "object", properties: { secretName: { type: "string" }, payload: { type: "string", description: "The secret value to store" } }, required: ["secretName", "payload"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const sm = google.secretmanager({ version: "v1", auth });
        const b64 = Buffer.from(params.payload).toString("base64");
        const parent = params.secretName.startsWith("projects/") ? params.secretName : `projects/${p}/secrets/${params.secretName}`;
        const res = await sm.projects.secrets.addVersion({ parent, requestBody: { payload: { data: b64 } } });
        return { name: res.data.name, state: res.data.state, createTime: res.data.createTime };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "secretmanager_delete_secret",
    description: "Delete a secret (and all its versions) from Secret Manager",
    input_schema: { type: "object", properties: { secretName: { type: "string" } }, required: ["secretName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const sm = google.secretmanager({ version: "v1", auth });
        const name = params.secretName.startsWith("projects/") ? params.secretName : `projects/${p}/secrets/${params.secretName}`;
        await sm.projects.secrets.delete({ name });
        return { success: true, deleted: name };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── IAM Extended ──────────────────────────────────────────
  {
    name: "iam_list_roles",
    description: "List IAM roles available in the project (custom + predefined)",
    input_schema: { type: "object", properties: { view: { type: "string", enum: ["BASIC", "FULL"] } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const iam = google.iam({ version: "v1", auth });
        const res = await iam.projects.roles.list({ parent: `projects/${p}`, view: params.view || "BASIC" });
        return { roles: (res.data.roles || []).map(r => ({ name: r.name, title: r.title, stage: r.stage, deleted: r.deleted })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "iam_create_service_account",
    description: "Create a new IAM service account",
    input_schema: { type: "object", properties: { accountId: { type: "string" }, displayName: { type: "string" }, description: { type: "string" } }, required: ["accountId"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const iam = google.iam({ version: "v1", auth });
        const res = await iam.projects.serviceAccounts.create({ name: `projects/${p}`, requestBody: { accountId: params.accountId, serviceAccount: { displayName: params.displayName || params.accountId, description: params.description || "" } } });
        return { name: res.data.name, email: res.data.email, uniqueId: res.data.uniqueId };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "iam_delete_service_account",
    description: "Delete an IAM service account",
    input_schema: { type: "object", properties: { email: { type: "string", description: "Service account email" } }, required: ["email"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const iam = google.iam({ version: "v1", auth });
        await iam.projects.serviceAccounts.delete({ name: `projects/${p}/serviceAccounts/${params.email}` });
        return { success: true, deleted: params.email };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "iam_list_service_account_keys",
    description: "List keys for a service account",
    input_schema: { type: "object", properties: { email: { type: "string" } }, required: ["email"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const iam = google.iam({ version: "v1", auth });
        const res = await iam.projects.serviceAccounts.keys.list({ name: `projects/${p}/serviceAccounts/${params.email}` });
        return { keys: (res.data.keys || []).map(k => ({ name: k.name, keyType: k.keyType, validAfterTime: k.validAfterTime, validBeforeTime: k.validBeforeTime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  // ── Certificate Authority Service ─────────────────────────
  {
    name: "cas_list_ca_pools",
    description: "List Certificate Authority Service CA pools",
    input_schema: { type: "object", properties: { location: { type: "string" } } },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId); const p = getProjectId(agentId);
        const cas = google.privateca({ version: "v1", auth });
        const res = await cas.projects.locations.caPools.list({ parent: `projects/${p}/locations/${params.location || "us-central1"}` });
        return { caPools: (res.data.caPools || []).map(c => ({ name: c.name, tier: c.tier, state: c.state })) };
      } catch (e) { return { error: e.message }; }
    },
  },
  {
    name: "cas_list_certificates",
    description: "List issued certificates in a CA pool",
    input_schema: { type: "object", properties: { caPoolName: { type: "string", description: "Full CA pool resource name" } }, required: ["caPoolName"] },
    handler: async (params, agentId) => {
      try {
        const auth = getAuth(agentId);
        const cas = google.privateca({ version: "v1", auth });
        const res = await cas.projects.locations.caPools.certificates.list({ parent: params.caPoolName });
        return { certificates: (res.data.certificates || []).map(c => ({ name: c.name, subjectDescription: c.certificateDescription?.subjectDescription, revocationDetails: c.revocationDetails, createTime: c.createTime, expireTime: c.lifetime })) };
      } catch (e) { return { error: e.message }; }
    },
  },
];

module.exports = { SECURITY_TOOL_DEFS };
