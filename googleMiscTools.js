/**
 * googleMiscTools.js — Remaining Google API tools
 * Covers: Firebase, Android Management, Chrome UX Report, Dataflow,
 *         Datastream, Healthcare, Cloud Channel, Service Management,
 *         Service Usage, Secret Manager, Cloud Functions, Cloud Run,
 *         Firestore, Cloud Scheduler, Domains, Certificate Manager,
 *         Network Management, DNS, Container/GKE, Binary Authorization,
 *         Web Security Scanner, reCAPTCHA, Service Directory,
 *         Workflows, Eventarc, API Gateway, Apigee
 */
const { google } = require("googleapis");
const path = require("path");

function getAuth(agentId) {
  return require(path.join("/root/rag/agents", agentId, "google_auth", "googleClient.js")).oauth2Client;
}
function getProjectId(agentId) {
  const c = require(path.join("/root/rag/agents", agentId, "google_auth", "credentials.json"));
  return c.installed?.project_id || c.web?.project_id || "unknown";
}

const MISC_TOOL_DEFS = [

  // ── Firebase ──
  { name: "firebase_list_projects", description: "List Firebase projects",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const fb = google.firebase({ version:"v1beta1", auth });
      const res = await fb.projects.list({});
      return res.data;
    }
  },
  { name: "firebase_list_apps", description: "List apps in a Firebase project",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, projectId:{type:"string"} }, required:["agentId","projectId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const fb = google.firebase({ version:"v1beta1", auth });
      const res = await fb.projects.webApps.list({ parent:`projects/${args.projectId}` });
      return res.data;
    }
  },

  // ── Firestore ──
  { name: "firestore_list_documents", description: "List Firestore documents in a collection",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, collection:{type:"string"}, pageSize:{type:"number"} }, required:["agentId","collection"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const fs = google.firestore({ version:"v1", auth });
      const res = await fs.projects.databases.documents.list({ parent:`projects/${p}/databases/(default)/documents`, collectionId:args.collection, pageSize:args.pageSize||20 });
      return res.data;
    }
  },
  { name: "firestore_get_document", description: "Get a specific Firestore document",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, documentPath:{type:"string"} }, required:["agentId","documentPath"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const fs = google.firestore({ version:"v1", auth });
      const res = await fs.projects.databases.documents.get({ name:`projects/${p}/databases/(default)/documents/${args.documentPath}` });
      return res.data;
    }
  },

  // ── Cloud Functions ──
  { name: "cloudfunctions_list", description: "List Cloud Functions",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const cf = google.cloudfunctions({ version:"v2", auth });
      const res = await cf.projects.locations.functions.list({ parent:`projects/${p}/locations/${args.location||"-"}` });
      return res.data;
    }
  },
  { name: "cloudfunctions_get", description: "Get details of a Cloud Function",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, functionName:{type:"string"} }, required:["agentId","functionName"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const cf = google.cloudfunctions({ version:"v2", auth });
      const res = await cf.projects.locations.functions.get({ name:args.functionName });
      return res.data;
    }
  },

  // ── Cloud Run ──
  { name: "cloudrun_list_services", description: "List Cloud Run services",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const run = google.run({ version:"v2", auth });
      const res = await run.projects.locations.services.list({ parent:`projects/${p}/locations/${args.location||"-"}` });
      return res.data;
    }
  },
  { name: "cloudrun_get_service", description: "Get a Cloud Run service",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, serviceName:{type:"string"} }, required:["agentId","serviceName"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const run = google.run({ version:"v2", auth });
      const res = await run.projects.locations.services.get({ name:args.serviceName });
      return res.data;
    }
  },

  // ── Cloud Scheduler ──
  { name: "scheduler_list_jobs", description: "List Cloud Scheduler jobs",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const sched = google.cloudscheduler({ version:"v1", auth });
      const res = await sched.projects.locations.jobs.list({ parent:`projects/${p}/locations/${args.location||"us-central1"}` });
      return res.data;
    }
  },
  { name: "scheduler_run_job", description: "Manually trigger a Cloud Scheduler job",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, jobName:{type:"string"} }, required:["agentId","jobName"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const sched = google.cloudscheduler({ version:"v1", auth });
      const res = await sched.projects.locations.jobs.run({ name:args.jobName });
      return res.data;
    }
  },

  // ── Secret Manager ──
  { name: "secretmanager_list_secrets", description: "List secrets in Secret Manager",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const sm = google.secretmanager({ version:"v1", auth });
      const res = await sm.projects.secrets.list({ parent:`projects/${p}` });
      return res.data;
    }
  },
  { name: "secretmanager_get_secret_version", description: "Access a secret version's payload",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, secretName:{type:"string"}, version:{type:"string"} }, required:["agentId","secretName"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const sm = google.secretmanager({ version:"v1", auth });
      const res = await sm.projects.secrets.versions.access({ name:`projects/${p}/secrets/${args.secretName}/versions/${args.version||"latest"}` });
      return res.data;
    }
  },

  // ── Service Usage ──
  { name: "serviceusage_list_services", description: "List enabled APIs/services for a project",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, filter:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const su = google.serviceusage({ version:"v1", auth });
      const res = await su.services.list({ parent:`projects/${p}`, filter:args.filter||"state:ENABLED" });
      return res.data;
    }
  },

  // ── Service Management ──
  { name: "servicemanagement_list_services", description: "List managed services",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const sm = google.servicemanagement({ version:"v1", auth });
      const res = await sm.services.list({ producerProjectId:getProjectId(args.agentId) });
      return res.data;
    }
  },

  // ── Cloud DNS ──
  { name: "dns_list_zones", description: "List Cloud DNS managed zones",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const dns = google.dns({ version:"v1", auth });
      const res = await dns.managedZones.list({ project:p });
      return res.data;
    }
  },
  { name: "dns_list_records", description: "List DNS records in a zone",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, managedZone:{type:"string"} }, required:["agentId","managedZone"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const dns = google.dns({ version:"v1", auth });
      const res = await dns.resourceRecordSets.list({ project:p, managedZone:args.managedZone });
      return res.data;
    }
  },

  // ── GKE / Container ──
  { name: "gke_list_clusters", description: "List GKE clusters",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const container = google.container({ version:"v1", auth });
      const res = await container.projects.locations.clusters.list({ parent:`projects/${p}/locations/${args.location||"-"}` });
      return res.data;
    }
  },

  // ── Cloud Domains ──
  { name: "domains_list_registrations", description: "List domain registrations in Cloud Domains",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string",description:"Region/location, default: global"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const dom = google.domains({ version:"v1", auth });
      const res = await dom.projects.locations.registrations.list({ parent:`projects/${p}/locations/${args.location||"global"}` });
      return res.data;
    }
  },

  // ── Certificate Manager ──
  { name: "certmanager_list_certificates", description: "List certificates in Certificate Manager",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string",description:"Region/location, default: global"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const cm = google.certificatemanager({ version:"v1", auth });
      const res = await cm.projects.locations.certificates.list({ parent:`projects/${p}/locations/${args.location||"global"}` });
      return res.data;
    }
  },

  // ── Workflows ──
  { name: "workflows_list", description: "List Cloud Workflows",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const wf = google.workflows({ version:"v1", auth });
      const res = await wf.projects.locations.workflows.list({ parent:`projects/${p}/locations/${args.location||"-"}` });
      return res.data;
    }
  },
  { name: "workflows_execute", description: "Execute a Cloud Workflow",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, workflowName:{type:"string"}, argument:{type:"string"} }, required:["agentId","workflowName"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const wfExec = google.workflowexecutions({ version:"v1", auth });
      const res = await wfExec.projects.locations.workflows.executions.create({ parent:args.workflowName, requestBody:{ argument:args.argument||"{}" } });
      return res.data;
    }
  },

  // ── Eventarc ──
  { name: "eventarc_list_triggers", description: "List Eventarc triggers",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const ea = google.eventarc({ version:"v1", auth });
      const res = await ea.projects.locations.triggers.list({ parent:`projects/${p}/locations/${args.location||"-"}` });
      return res.data;
    }
  },

  // ── API Gateway ──
  { name: "apigateway_list_apis", description: "List APIs in API Gateway",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string",description:"Region/location, default: global"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const ag = google.apigateway({ version:"v1", auth });
      const res = await ag.projects.locations.apis.list({ parent:`projects/${p}/locations/${args.location||"global"}` });
      return res.data;
    }
  },
  { name: "apigateway_list_gateways", description: "List gateways in API Gateway",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string",description:"Region/location, default: global"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const ag = google.apigateway({ version:"v1", auth });
      const res = await ag.projects.locations.gateways.list({ parent:`projects/${p}/locations/${args.location||"global"}` });
      return res.data;
    }
  },

  // ── Android Management ──
  { name: "androidmgmt_list_enterprises", description: "List Android Management enterprises",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const am = google.androidmanagement({ version:"v1", auth });
      const res = await am.enterprises.list({});
      return res.data;
    }
  },

  // ── Chrome UX Report ──
  { name: "crux_query_record", description: "Query Chrome UX Report for a URL or origin",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, url:{type:"string"}, origin:{type:"string"}, formFactor:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const crux = google.chromeuxreport({ version:"v1", auth });
      const body = {};
      if (args.url) body.url = args.url;
      if (args.origin) body.origin = args.origin;
      if (args.formFactor) body.formFactor = args.formFactor;
      const res = await crux.records.queryRecord({ requestBody:body });
      return res.data;
    }
  },

  // ── Web Security Scanner ──
  { name: "websecscanner_list_scan_configs", description: "List Web Security Scanner scan configs",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const wss = google.websecurityscanner({ version:"v1", auth });
      const res = await wss.projects.scanConfigs.list({ parent:`projects/${p}` });
      return res.data;
    }
  },

  // ── reCAPTCHA Enterprise ──
  { name: "recaptcha_list_keys", description: "List reCAPTCHA Enterprise keys",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const rc = google.recaptchaenterprise({ version:"v1", auth });
      const res = await rc.projects.keys.list({ parent:`projects/${p}` });
      return res.data;
    }
  },
  { name: "recaptcha_create_assessment", description: "Create a reCAPTCHA assessment for a token",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, token:{type:"string"}, siteKey:{type:"string"}, expectedAction:{type:"string"} }, required:["agentId","token","siteKey"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const rc = google.recaptchaenterprise({ version:"v1", auth });
      const res = await rc.projects.assessments.create({ parent:`projects/${p}`, requestBody:{ event:{ token:args.token, siteKey:args.siteKey, expectedAction:args.expectedAction } } });
      return res.data;
    }
  },

  // ── Dataflow ──
  { name: "dataflow_list_jobs", description: "List Dataflow jobs",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const df = google.dataflow({ version:"v1b3", auth });
      const res = await df.projects.locations.jobs.list({ projectId:p, location:args.location||"-" });
      return res.data;
    }
  },

  // ── Service Directory ──
  { name: "servicedirectory_list_namespaces", description: "List Service Directory namespaces",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const sd = google.servicedirectory({ version:"v1", auth });
      const res = await sd.projects.locations.namespaces.list({ parent:`projects/${p}/locations/${args.location||"us-central1"}` });
      return res.data;
    }
  },

  // ── Cloud Channel ──
  { name: "cloudchannel_list_customers", description: "List Cloud Channel customers",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, accountName:{type:"string"} }, required:["agentId","accountName"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const cc = google.cloudchannel({ version:"v1", auth });
      const res = await cc.accounts.customers.list({ parent:args.accountName });
      return res.data;
    }
  },

  // ── Healthcare API ──
  { name: "healthcare_list_datasets", description: "List Cloud Healthcare datasets",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, location:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const p = getProjectId(args.agentId);
      const hc = google.healthcare({ version:"v1", auth });
      const res = await hc.projects.locations.datasets.list({ parent:`projects/${p}/locations/${args.location||"us-central1"}` });
      return res.data;
    }
  },
];

module.exports = { MISC_TOOL_DEFS };
