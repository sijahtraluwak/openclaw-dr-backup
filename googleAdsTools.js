/**
 * googleAdsTools.js — Advertising & Marketing Google API tools
 * Covers: AdSense, AdMob, Search Console, My Business, Display & Video 360,
 *         Search Ads 360, Campaign Manager, Tag Manager, Firebase Dynamic Links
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

const ADS_TOOL_DEFS = [

  // ── AdSense ──
  { name: "adsense_list_accounts", description: "List AdSense accounts",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const as = google.adsense({ version:"v2", auth });
      const res = await as.accounts.list({});
      return res.data;
    }
  },
  { name: "adsense_list_adclients", description: "List ad clients for an AdSense account",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, accountId:{type:"string"} }, required:["agentId","accountId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const as = google.adsense({ version:"v2", auth });
      const res = await as.accounts.adclients.list({ parent:`accounts/${args.accountId}` });
      return res.data;
    }
  },
  { name: "adsense_generate_report", description: "Generate an AdSense earnings report",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, accountId:{type:"string"}, startDate:{type:"string"}, endDate:{type:"string"}, metrics:{type:"array",items:{type:"string"}} }, required:["agentId","accountId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const as = google.adsense({ version:"v2", auth });
      const params = { account:`accounts/${args.accountId}` };
      if (args.startDate) { const d = args.startDate.split("-"); params["startDate.year"]=d[0]; params["startDate.month"]=d[1]; params["startDate.day"]=d[2]; }
      if (args.endDate) { const d = args.endDate.split("-"); params["endDate.year"]=d[0]; params["endDate.month"]=d[1]; params["endDate.day"]=d[2]; }
      if (args.metrics) params.metrics = args.metrics;
      const res = await as.accounts.reports.generate(params);
      return res.data;
    }
  },

  // ── AdMob ──
  { name: "admob_list_accounts", description: "List AdMob accounts",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const admob = google.admob({ version:"v1", auth });
      const res = await admob.accounts.list({});
      return res.data;
    }
  },
  { name: "admob_list_apps", description: "List apps in an AdMob account",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, accountId:{type:"string"} }, required:["agentId","accountId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const admob = google.admob({ version:"v1", auth });
      const res = await admob.accounts.apps.list({ parent:`accounts/${args.accountId}` });
      return res.data;
    }
  },

  // ── Search Console ──
  { name: "searchconsole_list_sites", description: "List verified sites in Google Search Console",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const sc = google.searchconsole({ version:"v1", auth });
      const res = await sc.sites.list({});
      return res.data;
    }
  },
  { name: "searchconsole_query_analytics", description: "Query search analytics (clicks, impressions, CTR, position)",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, siteUrl:{type:"string"}, startDate:{type:"string"}, endDate:{type:"string"}, dimensions:{type:"array",items:{type:"string"}}, rowLimit:{type:"number"} }, required:["agentId","siteUrl","startDate","endDate"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const sc = google.searchconsole({ version:"v1", auth });
      const res = await sc.searchanalytics.query({ siteUrl:args.siteUrl, requestBody:{ startDate:args.startDate, endDate:args.endDate, dimensions:args.dimensions||["query"], rowLimit:args.rowLimit||100 } });
      return res.data;
    }
  },
  { name: "searchconsole_list_sitemaps", description: "List sitemaps for a site",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, siteUrl:{type:"string"} }, required:["agentId","siteUrl"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const sc = google.searchconsole({ version:"v1", auth });
      const res = await sc.sitemaps.list({ siteUrl:args.siteUrl });
      return res.data;
    }
  },
  { name: "searchconsole_inspect_url", description: "Inspect a URL's index status",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, siteUrl:{type:"string"}, inspectionUrl:{type:"string"} }, required:["agentId","siteUrl","inspectionUrl"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const sc = google.searchconsole({ version:"v1", auth });
      const res = await sc.urlInspection.index.inspect({ requestBody:{ inspectionUrl:args.inspectionUrl, siteUrl:args.siteUrl } });
      return res.data;
    }
  },

  // ── Google My Business (Business Profile) ──
  { name: "mybusiness_list_accounts", description: "List Google My Business accounts",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const mb = google.mybusinessaccountmanagement({ version:"v1", auth });
      const res = await mb.accounts.list({});
      return res.data;
    }
  },
  { name: "mybusiness_list_locations", description: "List locations for a business account",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, accountId:{type:"string"} }, required:["agentId","accountId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const mb = google.mybusinessbusinessinformation({ version:"v1", auth });
      const res = await mb.accounts.locations.list({ parent:`accounts/${args.accountId}`, readMask:"name,title,storefrontAddress" });
      return res.data;
    }
  },

  // ── Tag Manager ──
  { name: "tagmanager_list_accounts", description: "List Google Tag Manager accounts",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const tm = google.tagmanager({ version:"v2", auth });
      const res = await tm.accounts.list({});
      return res.data;
    }
  },
  { name: "tagmanager_list_containers", description: "List containers in a Tag Manager account",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, accountPath:{type:"string",description:"accounts/ACCOUNT_ID"} }, required:["agentId","accountPath"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const tm = google.tagmanager({ version:"v2", auth });
      const res = await tm.accounts.containers.list({ parent:args.accountPath });
      return res.data;
    }
  },
  { name: "tagmanager_list_tags", description: "List tags in a GTM workspace",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, workspacePath:{type:"string"} }, required:["agentId","workspacePath"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const tm = google.tagmanager({ version:"v2", auth });
      const res = await tm.accounts.containers.workspaces.tags.list({ parent:args.workspacePath });
      return res.data;
    }
  },

  // ── Display & Video 360 ──
  { name: "dv360_list_advertisers", description: "List advertisers in Display & Video 360",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, partnerId:{type:"string"} }, required:["agentId","partnerId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const dv = google.displayvideo({ version:"v3", auth });
      const res = await dv.advertisers.list({ partnerId:args.partnerId });
      return res.data;
    }
  },
  { name: "dv360_list_campaigns", description: "List campaigns for a DV360 advertiser",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, advertiserId:{type:"string"} }, required:["agentId","advertiserId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const dv = google.displayvideo({ version:"v3", auth });
      const res = await dv.advertisers.campaigns.list({ advertiserId:args.advertiserId });
      return res.data;
    }
  },

  // ── Search Ads 360 ──
  { name: "sa360_search", description: "Run a Search Ads 360 report query",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, customerId:{type:"string"}, query:{type:"string"} }, required:["agentId","customerId","query"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const sa = google.searchads360({ version:"v0", auth });
      const res = await sa.customers.searchAds360.search({ customerId:args.customerId, requestBody:{ query:args.query } });
      return res.data;
    }
  },

  // ── Campaign Manager 360 ──
  { name: "cm360_list_campaigns", description: "List campaigns in Campaign Manager 360",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, profileId:{type:"string"} }, required:["agentId","profileId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const cm = google.dfareporting({ version:"v4", auth });
      const res = await cm.campaigns.list({ profileId:args.profileId });
      return res.data;
    }
  },

  // ── Google Analytics Admin ──
  { name: "analytics_admin_list_accounts", description: "List Google Analytics 4 accounts",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const aa = google.analyticsadmin({ version:"v1beta", auth });
      const res = await aa.accounts.list({});
      return res.data;
    }
  },
  { name: "analytics_admin_list_properties", description: "List GA4 properties",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, filter:{type:"string",description:"e.g. parent:accounts/ACCOUNT_ID"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const aa = google.analyticsadmin({ version:"v1beta", auth });
      const res = await aa.properties.list({ filter:args.filter||"" });
      return res.data;
    }
  },

  // ── AdMob Network Report ──
  { name: "admob_generate_network_report", description: "Generate an AdMob network report for ad revenue and performance metrics",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, accountId:{type:"string",description:"AdMob publisher account ID e.g. pub-XXXXXXXXXXXXXXXX"}, startDate:{type:"object",description:"{ year, month, day }",properties:{year:{type:"integer"},month:{type:"integer"},day:{type:"integer"}}}, endDate:{type:"object",properties:{year:{type:"integer"},month:{type:"integer"},day:{type:"integer"}}}, dimensions:{type:"array",items:{type:"string"},description:"e.g. [DATE,APP,AD_UNIT]"}, metrics:{type:"array",items:{type:"string"},description:"e.g. [ESTIMATED_EARNINGS,IMPRESSIONS,CLICKS]"} }, required:["agentId","accountId","startDate","endDate","metrics"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const admob = google.admob({ version:"v1", auth });
      const res = await admob.accounts.networkReport.generate({
        parent: `accounts/${args.accountId}`,
        requestBody: {
          reportSpec: {
            dateRange: { startDate: args.startDate, endDate: args.endDate },
            dimensions: args.dimensions || ["DATE"],
            metrics: args.metrics
          }
        }
      });
      return res.data;
    }
  },
];

module.exports = { ADS_TOOL_DEFS };
