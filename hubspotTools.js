/**
 * hubspotTools.js — HubSpot CRM tools for Sijahtra agent
 * Portal: 246295587 (NA2)
 * Covers: contacts, companies, deals, notes, pipeline, CSV import
 */

const https = require("https");

const HUBSPOT_BASE = "api.hubapi.com";

function getApiKey(agentId) {
  if (agentId) {
    const perAgentKey = process.env["HUBSPOT_API_KEY_" + agentId.toUpperCase()];
    if (perAgentKey) return perAgentKey;
  }
  // Legacy fallbacks
  return process.env.HUBSPOT_TOKEN || process.env.HUBSPOT_API_KEY_SIJAHTRA || "";
}

function hsRequest(method, path, body, agentId) {
  return new Promise((resolve, reject) => {
    const key = getApiKey(agentId);
    if (!key) return reject(new Error("HUBSPOT_API_KEY_SIJAHTRA not set in environment"));
    const bodyStr = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: HUBSPOT_BASE,
      path,
      method,
      headers: {
        "Authorization": `Bearer ${key}`,
        "Content-Type": "application/json",
        ...(bodyStr ? { "Content-Length": Buffer.byteLength(bodyStr) } : {}),
      },
    };
    const req = https.request(opts, (res) => {
      let data = "";
      res.on("data", c => data += c);
      res.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 400) reject(new Error(`HubSpot ${res.statusCode}: ${data.slice(0, 300)}`));
          else resolve(parsed);
        } catch (e) { resolve(data); }
      });
    });
    req.on("error", reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

const HUBSPOT_TOOL_DEFS = [

  // ── Contacts ────────────────────────────────────────────────────────────────

  {
    name: "hubspot_search_contacts",
    description: "Search HubSpot CRM contacts by name, company, email, or category. Returns matching contacts with key properties.",
    input_schema: {
      type: "object",
      properties: {
        query:    { type: "string", description: "Search term — name, company, email, or keyword" },
        limit:    { type: "number", description: "Max results (default 20, max 100)" },
        category: { type: "string", description: "Filter by category tag: Restaurant, Hotel, Retail, Luxury, etc." },
      },
    },
    handler: async (args, agentId) => {
      const limit = Math.min(args.limit || 20, 100);
      const filters = [];
      if (args.query) {
        filters.push({ propertyName: "company", operator: "CONTAINS_TOKEN", value: args.query });
      }
      if (args.category) {
        filters.push({ propertyName: "industry", operator: "EQ", value: args.category });
      }
      const body = {
        ...(filters.length ? { filterGroups: [{ filters }] } : {}),
        properties: ["firstname", "lastname", "company", "email", "phone", "country", "hs_lead_status", "industry"],
        limit,
        sorts: [{ propertyName: "createdate", direction: "DESCENDING" }],
      };
      return hsRequest("POST", "/crm/v3/objects/contacts/search", body, agentId);
    },
  },

  {
    name: "hubspot_get_contact",
    description: "Get a specific HubSpot contact by contact ID or email address.",
    input_schema: {
      type: "object",
      properties: {
        contact_id: { type: "string", description: "HubSpot contact ID" },
        email:      { type: "string", description: "Contact email address (alternative to contact_id)" },
      },
    },
    handler: async (args, agentId) => {
      if (args.contact_id) {
        return hsRequest("GET", `/crm/v3/objects/contacts/${args.contact_id}?properties=firstname,lastname,company,email,phone,country,lifecyclestage,hs_lead_status`, agentId);
      }
      if (args.email) {
        const res = await hsRequest("POST", "/crm/v3/objects/contacts/search", {
          filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: args.email }] }],
          properties: ["firstname", "lastname", "company", "email", "phone", "country", "lifecyclestage"],
          limit: 1,
        });
        return res.results?.[0] || { error: "Contact not found" };
      }
      throw new Error("Provide contact_id or email");
    },
  },

  {
    name: "hubspot_create_contact",
    description: "Create a new contact in HubSpot CRM.",
    input_schema: {
      type: "object",
      properties: {
        company:          { type: "string", description: "Company or organisation name" },
        firstname:        { type: "string" },
        lastname:         { type: "string" },
        email:            { type: "string" },
        phone:            { type: "string" },
        website:          { type: "string" },
        country:          { type: "string" },
        lifecycle_stage:  { type: "string", description: "lead, marketingqualifiedlead, salesqualifiedlead, opportunity, customer" },
        notes:            { type: "string", description: "Initial notes about this contact" },
        category:         { type: "string", description: "Category: Restaurant, Hotel, Retail, Luxury, etc." },
      },
      required: ["company"],
    },
    handler: async (args, agentId) => {
      const props = {
        company:         args.company,
        firstname:       args.firstname || "",
        lastname:        args.lastname  || "",
        email:           args.email     || "",
        phone:           args.phone     || "",
        website:         args.website   || "",
        country:         args.country   || "",
        lifecyclestage:  args.lifecycle_stage || "lead",
        hs_lead_status:  "NEW",
      };
      return hsRequest("POST", "/crm/v3/objects/contacts", { properties: props }, agentId);
    },
  },

  {
    name: "hubspot_update_contact",
    description: "Update properties on an existing HubSpot contact.",
    input_schema: {
      type: "object",
      properties: {
        contact_id:      { type: "string", description: "HubSpot contact ID" },
        lifecycle_stage: { type: "string" },
        lead_status:     { type: "string", description: "NEW, OPEN, IN_PROGRESS, OPEN_DEAL, UNQUALIFIED, ATTEMPTED_TO_CONTACT, CONNECTED, BAD_TIMING" },
        notes:           { type: "string" },
        email:           { type: "string" },
        phone:           { type: "string" },
        company:         { type: "string" },
      },
      required: ["contact_id"],
    },
    handler: async (args, agentId) => {
      const props = {};
      if (args.lifecycle_stage) props.lifecyclestage  = args.lifecycle_stage;
      if (args.lead_status)     props.hs_lead_status   = args.lead_status;
      if (args.email)           props.email             = args.email;
      if (args.phone)           props.phone             = args.phone;
      if (args.company)         props.company           = args.company;
      return hsRequest("PATCH", `/crm/v3/objects/contacts/${args.contact_id}`, { properties: props }, agentId);
    },
  },

  // ── Deals ────────────────────────────────────────────────────────────────────

  {
    name: "hubspot_list_deals",
    description: "List deals in the Sijahtra sales pipeline, optionally filtered by stage.",
    input_schema: {
      type: "object",
      properties: {
        stage:    { type: "string", description: "Pipeline stage name to filter by" },
        limit:    { type: "number", description: "Max results (default 20)" },
      },
    },
    handler: async (args, agentId) => {
      const body = {
        ...(args.stage ? { filterGroups: [{ filters: [{ propertyName: "dealstage", operator: "EQ", value: args.stage }] }] } : {}),
        properties: ["dealname", "amount", "dealstage", "closedate", "hubspot_owner_id", "hs_lastmodifieddate"],
        limit: Math.min(args.limit || 20, 100),
        sorts: [{ propertyName: "hs_lastmodifieddate", direction: "DESCENDING" }],
      };
      return hsRequest("POST", "/crm/v3/objects/deals/search", body, agentId);
    },
  },

  {
    name: "hubspot_create_deal",
    description: "Create a new deal in the Sijahtra sales pipeline.",
    input_schema: {
      type: "object",
      properties: {
        deal_name:   { type: "string", description: "e.g. 'Harrods — Kopi Luwak Wholesale'" },
        stage:       { type: "string", description: "appointmentscheduled, qualifiedtobuy, presentationscheduled, decisionmakerboughtin, contractsent, closedwon, closedlost" },
        amount:      { type: "number", description: "Deal value in USD" },
        close_date:  { type: "string", description: "Expected close date YYYY-MM-DD" },
        contact_id:  { type: "string", description: "Associate with this contact ID" },
      },
      required: ["deal_name"],
    },
    handler: async (args, agentId) => {
      const deal = await hsRequest("POST", "/crm/v3/objects/deals", {
        properties: {
          dealname:    args.deal_name,
          dealstage:   args.stage || "appointmentscheduled",
          amount:      args.amount ? String(args.amount) : "",
          closedate:   args.close_date || "",
          pipeline:    "default",
        },
      });
      // Associate contact if provided
      if (args.contact_id && deal.id) {
        await hsRequest("PUT", `/crm/v3/objects/deals/${deal.id}/associations/contacts/${args.contact_id}/deal_to_contact`, {}).catch(() => {});
      }
      return deal;
    },
  },

  {
    name: "hubspot_update_deal",
    description: "Update a deal's stage, amount, or close date.",
    input_schema: {
      type: "object",
      properties: {
        deal_id:    { type: "string" },
        stage:      { type: "string" },
        amount:     { type: "number" },
        close_date: { type: "string" },
      },
      required: ["deal_id"],
    },
    handler: async (args, agentId) => {
      const props = {};
      if (args.stage)      props.dealstage = args.stage;
      if (args.amount)     props.amount    = String(args.amount);
      if (args.close_date) props.closedate = args.close_date;
      return hsRequest("PATCH", `/crm/v3/objects/deals/${args.deal_id}`, { properties: props }, agentId);
    },
  },

  // ── Notes & Engagement ───────────────────────────────────────────────────────

  {
    name: "hubspot_add_note",
    description: "Add a note or call log to a HubSpot contact or deal.",
    input_schema: {
      type: "object",
      properties: {
        note_body:  { type: "string", description: "Note content" },
        contact_id: { type: "string", description: "Associate note with this contact" },
        deal_id:    { type: "string", description: "Associate note with this deal" },
      },
      required: ["note_body"],
    },
    handler: async (args, agentId) => {
      const note = await hsRequest("POST", "/crm/v3/objects/notes", {
        properties: {
          hs_note_body:      args.note_body,
          hs_timestamp:      Date.now(),
        },
      });
      if (args.contact_id && note.id) {
        await hsRequest("PUT", `/crm/v3/objects/notes/${note.id}/associations/contacts/${args.contact_id}/note_to_contact`, {}).catch(() => {});
      }
      if (args.deal_id && note.id) {
        await hsRequest("PUT", `/crm/v3/objects/notes/${note.id}/associations/deals/${args.deal_id}/note_to_deal`, {}).catch(() => {});
      }
      return note;
    },
  },

  // ── Pipeline & Meta ──────────────────────────────────────────────────────────

  {
    name: "hubspot_get_pipeline",
    description: "Get the Sijahtra sales pipeline stages and their IDs.",
    input_schema: { type: "object", properties: {} },
    handler: async () => {
      return hsRequest("GET", "/crm/v3/pipelines/deals", agentId);
    },
  },

  {
    name: "hubspot_get_contact_count",
    description: "Get total contact count and breakdown by lifecycle stage in HubSpot.",
    input_schema: { type: "object", properties: {} },
    handler: async () => {
      const res = await hsRequest("POST", "/crm/v3/objects/contacts/search", {
        ...({}),
        properties: ["lifecyclestage"],
        limit: 1,
      });
      return { total: res.total, message: `${res.total} contacts in HubSpot CRM` };
    },
  },

  // ── Companies ────────────────────────────────────────────────────────────────

  {
    name: "hubspot_search_companies",
    description: "Search HubSpot companies by name or domain.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Company name or domain" },
        limit: { type: "number" },
      },
    },
    handler: async (args, agentId) => {
      return hsRequest("POST", "/crm/v3/objects/companies/search", {
        filterGroups: args.query ? [{ filters: [{ propertyName: "name", operator: "CONTAINS_TOKEN", value: args.query }] }] : [],
        properties: ["name", "domain", "country", "industry", "phone"],
        limit: Math.min(args.limit || 20, 100, agentId),
      });
    },
  },

];

module.exports = { HUBSPOT_TOOL_DEFS };
