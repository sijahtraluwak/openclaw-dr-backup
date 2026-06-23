/**
 * googleWorkspaceTools.js — Workspace & Productivity Google API tools
 * Covers: Gmail Postmaster, Drive Activity, Drive Labels, Blogger,
 *         Admin SDK, Groups Settings, People API (extended), Keep, Forms,
 *         Chat, Classroom, Sites, Vault
 */
const { google } = require("googleapis");
const path = require("path");

function getAuth(agentId) {
  const clientPath = path.join("/root/rag/agents", agentId, "google_auth", "googleClient.js");
  return require(clientPath).oauth2Client;
}
function getProjectId(agentId) {
  const creds = require(path.join("/root/rag/agents", agentId, "google_auth", "credentials.json"));
  return creds.installed?.project_id || creds.web?.project_id || "unknown";
}

const WORKSPACE_TOOL_DEFS = [

  // ── Gmail Postmaster ──
  { name: "postmaster_list_domains", description: "List verified domains in Gmail Postmaster Tools",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const pm = google.gmailpostmastertools({ version:"v1", auth });
      const res = await pm.domains.list({});
      return res.data;
    }
  },
  { name: "postmaster_get_traffic_stats", description: "Get email traffic stats for a domain",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, domain:{type:"string"} }, required:["agentId","domain"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const pm = google.gmailpostmastertools({ version:"v1", auth });
      const res = await pm.domains.trafficStats.list({ parent:`domains/${args.domain}` });
      return res.data;
    }
  },

  // ── Drive Activity ──
  { name: "drive_activity_query", description: "Query recent Drive activity (file edits, shares, comments)",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, itemName:{type:"string",description:"items/FILE_ID"}, pageSize:{type:"number"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const da = google.driveactivity({ version:"v2", auth });
      const body = { pageSize:args.pageSize||20 };
      if (args.itemName) body.itemName = args.itemName;
      const res = await da.activity.query({ requestBody:body });
      return res.data;
    }
  },

  // ── Drive Labels ──
  { name: "drive_labels_list", description: "List available Drive labels",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const dl = google.drivelabels({ version:"v2", auth });
      const res = await dl.labels.list({ publishedOnly:true });
      return res.data;
    }
  },

  // ── Blogger ──
  { name: "blogger_list_blogs", description: "List blogs for the authenticated user",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const blogger = google.blogger({ version:"v3", auth });
      const res = await blogger.blogs.listByUser({ userId:"self" });
      return res.data;
    }
  },
  { name: "blogger_list_posts", description: "List posts in a blog",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, blogId:{type:"string"}, maxResults:{type:"number"} }, required:["agentId","blogId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const blogger = google.blogger({ version:"v3", auth });
      const res = await blogger.posts.list({ blogId:args.blogId, maxResults:args.maxResults||10 });
      return res.data;
    }
  },
  { name: "blogger_create_post", description: "Create a new blog post",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, blogId:{type:"string"}, title:{type:"string"}, content:{type:"string"}, labels:{type:"array",items:{type:"string"}} }, required:["agentId","blogId","title","content"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const blogger = google.blogger({ version:"v3", auth });
      const res = await blogger.posts.insert({ blogId:args.blogId, requestBody:{ title:args.title, content:args.content, labels:args.labels||[] } });
      return res.data;
    }
  },
  { name: "blogger_update_post", description: "Update an existing blog post",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, blogId:{type:"string"}, postId:{type:"string"}, title:{type:"string"}, content:{type:"string"} }, required:["agentId","blogId","postId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const blogger = google.blogger({ version:"v3", auth });
      const body = {};
      if (args.title) body.title = args.title;
      if (args.content) body.content = args.content;
      const res = await blogger.posts.update({ blogId:args.blogId, postId:args.postId, requestBody:body });
      return res.data;
    }
  },
  { name: "blogger_delete_post", description: "Delete a blog post",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, blogId:{type:"string"}, postId:{type:"string"} }, required:["agentId","blogId","postId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const blogger = google.blogger({ version:"v3", auth });
      await blogger.posts.delete({ blogId:args.blogId, postId:args.postId });
      return { deleted: true };
    }
  },

  // ── Admin SDK (Directory) ──
  { name: "admin_list_users", description: "List users in a Google Workspace domain (Admin SDK)",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, domain:{type:"string"}, maxResults:{type:"number"} }, required:["agentId","domain"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const admin = google.admin({ version:"directory_v1", auth });
      const res = await admin.users.list({ domain:args.domain, maxResults:args.maxResults||100 });
      return res.data;
    }
  },
  { name: "admin_list_groups", description: "List groups in a Workspace domain",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, domain:{type:"string"} }, required:["agentId","domain"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const admin = google.admin({ version:"directory_v1", auth });
      const res = await admin.groups.list({ domain:args.domain });
      return res.data;
    }
  },
  { name: "admin_list_org_units", description: "List organizational units",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, customerId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const admin = google.admin({ version:"directory_v1", auth });
      const res = await admin.orgunits.list({ customerId:args.customerId||"my_customer" });
      return res.data;
    }
  },

  // ── Groups Settings ──
  { name: "groups_get_settings", description: "Get settings for a Google Group",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, groupEmail:{type:"string"} }, required:["agentId","groupEmail"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const gs = google.groupssettings({ version:"v1", auth });
      const res = await gs.groups.get({ groupUniqueId:args.groupEmail });
      return res.data;
    }
  },

  // ── Google Forms ──
  { name: "forms_get", description: "Get a Google Form's structure and questions",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, formId:{type:"string"} }, required:["agentId","formId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const forms = google.forms({ version:"v1", auth });
      const res = await forms.forms.get({ formId:args.formId });
      return res.data;
    }
  },
  { name: "forms_list_responses", description: "List responses to a Google Form",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, formId:{type:"string"} }, required:["agentId","formId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const forms = google.forms({ version:"v1", auth });
      const res = await forms.forms.responses.list({ formId:args.formId });
      return res.data;
    }
  },

  // ── Google Chat ──
  { name: "chat_list_spaces", description: "List Google Chat spaces the bot is in",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const chat = google.chat({ version:"v1", auth });
      const res = await chat.spaces.list({});
      return res.data;
    }
  },
  { name: "chat_send_message", description: "Send a message to a Google Chat space",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, spaceName:{type:"string"}, text:{type:"string"} }, required:["agentId","spaceName","text"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const chat = google.chat({ version:"v1", auth });
      const res = await chat.spaces.messages.create({ parent:args.spaceName, requestBody:{ text:args.text } });
      return res.data;
    }
  },
  { name: "chat_list_messages", description: "List messages in a Google Chat space",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, spaceName:{type:"string"}, pageSize:{type:"number"} }, required:["agentId","spaceName"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const chat = google.chat({ version:"v1", auth });
      const res = await chat.spaces.messages.list({ parent:args.spaceName, pageSize:args.pageSize||25 });
      return res.data;
    }
  },

  // ── Google Classroom ──
  { name: "classroom_list_courses", description: "List Google Classroom courses",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const classroom = google.classroom({ version:"v1", auth });
      const res = await classroom.courses.list({});
      return res.data;
    }
  },
  { name: "classroom_list_coursework", description: "List assignments in a course",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, courseId:{type:"string"} }, required:["agentId","courseId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const classroom = google.classroom({ version:"v1", auth });
      const res = await classroom.courses.courseWork.list({ courseId:args.courseId });
      return res.data;
    }
  },

  // ── Google Vault ──
  { name: "vault_list_matters", description: "List Google Vault matters",
    input_schema: { type:"object", properties:{ agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const vault = google.vault({ version:"v1", auth });
      const res = await vault.matters.list({});
      return res.data;
    }
  },

  // ── People API (extended contacts) ──
  { name: "people_list_other_contacts", description: "List 'Other contacts' (auto-saved contacts)",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, pageSize:{type:"number"}, readMask:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const people = google.people({ version:"v1", auth });
      const res = await people.otherContacts.list({ pageSize:args.pageSize||100, readMask:args.readMask||"names,emailAddresses" });
      return res.data;
    }
  },
  { name: "people_search_contacts", description: "Search contacts by query string",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, query:{type:"string"}, pageSize:{type:"number"} }, required:["agentId","query"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const people = google.people({ version:"v1", auth });
      const res = await people.people.searchContacts({ query:args.query, pageSize:args.pageSize||10, readMask:"names,emailAddresses,phoneNumbers" });
      return res.data;
    }
  },

  // ── Google Keep ──
  { name: "keep_list_notes", description: "List Google Keep notes",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, pageSize:{type:"number"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const keep = google.keep({ version:"v1", auth });
      const res = await keep.notes.list({ pageSize:args.pageSize||20 });
      return res.data;
    }
  },
  { name: "keep_get_note", description: "Get a specific Google Keep note",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, noteId:{type:"string"} }, required:["agentId","noteId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const keep = google.keep({ version:"v1", auth });
      const res = await keep.notes.get({ name:`notes/${args.noteId}` });
      return res.data;
    }
  },

  // ── Google Sites ──
  { name: "sites_get_site", description: "Get a Google Sites site",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, siteName:{type:"string"} }, required:["agentId","siteName"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      // Sites v1 uses the older API — this may need adjustment
      const sites = google.sites || null;
      if (!sites) return { error: "Google Sites API not available in googleapis library" };
      return { note: "Sites API has limited REST support; use Drive API to manage Sites files" };
    }
  },
];

module.exports = { WORKSPACE_TOOL_DEFS };
