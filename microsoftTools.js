// microsoftTools.js — Microsoft Graph API tools for HotmailClaw
// Covers: Mail, Calendar, Contacts, OneDrive, To-Do, OneNote, User
// Only active for the "hotmail" agent; other agents get a clean error.

const https = require('https');
let _msAuth = null;
function getMsAuth() {
  if (!_msAuth) _msAuth = require('./microsoftAuthClient');
  return _msAuth;
}

const ALLOWED_AGENTS = ['hotmail', 'hotmailclaw'];

function _guardAgent(agentId) {
  if (!ALLOWED_AGENTS.includes(agentId)) {
    throw new Error(`[msTools] Tool not available for agent "${agentId}" — Microsoft Graph tools are restricted to HotmailClaw.`);
  }
}

function _graphRequest(accessToken, method, path, body) {
  return new Promise((resolve, reject) => {
    const postData = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: 'graph.microsoft.com',
      path:     '/v1.0' + path,
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        ...(postData ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) } : {}),
      },
    };
    const req = https.request(opts, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        if (res.statusCode === 204) { resolve({ success: true }); return; }
        if (!data.trim()) { resolve({ success: true, status: res.statusCode }); return; }
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 400) reject(new Error(`[Graph ${res.statusCode}] ${parsed?.error?.message || data}`));
          else resolve(parsed);
        } catch (e) {
          reject(new Error('[msTools] Failed to parse Graph response: ' + data.slice(0, 300)));
        }
      });
    });
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

async function graph(agentId, method, path, body) {
  _guardAgent(agentId);
  const token = await getMsAuth().getAccessToken();
  return _graphRequest(token, method, path, body);
}

const MS_TOOL_DEFS = [

  // ── USER ──────────────────────────────────────────────────────────────────
  {
    name: 'ms_user_profile',
    description: 'Get the Microsoft account profile for HotmailClaw (display name, email, id).',
    permission: 'auto',
    input_schema: { type: 'object', properties: {} },
    handler: async (params, agentId) => graph(agentId, 'GET', '/me'),
  },

  // ── MAIL ──────────────────────────────────────────────────────────────────
  {
    name: 'ms_email_list',
    description: 'List recent emails from the Hotmail/Outlook.com inbox. Returns sender, subject, date, preview, and message ID.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        folder:   { type: 'string', description: 'Folder name or ID. Defaults to "inbox". Options: inbox, sentitems, drafts, deleteditems, junkemail.' },
        top:      { type: 'number', description: 'Max emails to return. Default 20, max 50.' },
        filter:   { type: 'string', description: 'OData filter e.g. "isRead eq false" or "receivedDateTime ge 2026-06-01"' },
        search:   { type: 'string', description: 'Free-text search query across subject and body.' },
      },
    },
    handler: async (params, agentId) => {
      const folder = params.folder || 'inbox';
      const top    = Math.min(params.top || 20, 50);
      let path = `/me/mailFolders/${folder}/messages?$top=${top}&$select=id,subject,from,receivedDateTime,isRead,bodyPreview,hasAttachments&$orderby=receivedDateTime%20desc`;
      if (params.filter) path += `&$filter=${encodeURIComponent(params.filter)}`;
      if (params.search) path += `&$search=${encodeURIComponent('"' + params.search + '"')}`;
      const res = await graph(agentId, 'GET', path);
      return { count: res.value?.length, emails: res.value };
    },
  },

  {
    name: 'ms_email_read',
    description: 'Read the full content of a specific email by its message ID.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        message_id: { type: 'string', description: 'The email message ID from ms_email_list.' },
      },
      required: ['message_id'],
    },
    handler: async (params, agentId) => {
      return graph(agentId, 'GET', `/me/messages/${params.message_id}?$select=id,subject,from,toRecipients,ccRecipients,receivedDateTime,body,hasAttachments,attachments`);
    },
  },

  {
    name: 'ms_email_send',
    description: 'Send an email from the HotmailClaw Outlook.com account.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        to:      { type: 'string', description: 'Recipient email address. For multiple, comma-separate.' },
        subject: { type: 'string', description: 'Email subject line.' },
        body:    { type: 'string', description: 'Email body content (plain text or HTML).' },
        body_type: { type: 'string', description: '"Text" or "HTML". Default: "Text".' },
        cc:      { type: 'string', description: 'CC recipients, comma-separated.' },
        save_to_sent: { type: 'boolean', description: 'Save to Sent Items. Default true.' },
      },
      required: ['to', 'subject', 'body'],
    },
    handler: async (params, agentId) => {
      const toList = params.to.split(',').map(e => ({ emailAddress: { address: e.trim() } }));
      const ccList = params.cc ? params.cc.split(',').map(e => ({ emailAddress: { address: e.trim() } })) : [];
      const msg = {
        subject: params.subject,
        body: { contentType: params.body_type || 'Text', content: params.body },
        toRecipients: toList,
        ...(ccList.length ? { ccRecipients: ccList } : {}),
      };
      await graph(agentId, 'POST', `/me/sendMail`, {
        message: msg,
        saveToSentItems: params.save_to_sent !== false,
      });
      return { success: true, message: `Email sent to ${params.to}` };
    },
  },

  {
    name: 'ms_email_reply',
    description: 'Reply to an existing email by message ID.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        message_id: { type: 'string', description: 'The message ID to reply to.' },
        comment:    { type: 'string', description: 'Reply body text.' },
        reply_all:  { type: 'boolean', description: 'Reply to all recipients. Default false.' },
      },
      required: ['message_id', 'comment'],
    },
    handler: async (params, agentId) => {
      const endpoint = params.reply_all ? 'replyAll' : 'reply';
      await graph(agentId, 'POST', `/me/messages/${params.message_id}/${endpoint}`, { comment: params.comment });
      return { success: true };
    },
  },

  {
    name: 'ms_email_move',
    description: 'Move an email to a different folder (e.g. archive, deleteditems).',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        message_id:        { type: 'string', description: 'Message ID to move.' },
        destination_folder: { type: 'string', description: 'Target folder name or ID: inbox, archive, deleteditems, junkemail, etc.' },
      },
      required: ['message_id', 'destination_folder'],
    },
    handler: async (params, agentId) => {
      return graph(agentId, 'POST', `/me/messages/${params.message_id}/move`, { destinationId: params.destination_folder });
    },
  },

  {
    name: 'ms_email_mark_read',
    description: 'Mark an email as read or unread.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        message_id: { type: 'string' },
        is_read:    { type: 'boolean', description: 'true = mark read, false = mark unread.' },
      },
      required: ['message_id'],
    },
    handler: async (params, agentId) => {
      return graph(agentId, 'PATCH', `/me/messages/${params.message_id}`, { isRead: params.is_read !== false });
    },
  },

  // ── CALENDAR ──────────────────────────────────────────────────────────────
  {
    name: 'ms_calendar_list_events',
    description: 'List upcoming calendar events from the Outlook.com calendar.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        start: { type: 'string', description: 'Start date/time ISO 8601. Defaults to now.' },
        end:   { type: 'string', description: 'End date/time ISO 8601. Defaults to 7 days from now.' },
        top:   { type: 'number', description: 'Max events. Default 20.' },
      },
    },
    handler: async (params, agentId) => {
      const now   = new Date();
      const later = new Date(now.getTime() + 7 * 86400000);
      const start = params.start || now.toISOString();
      const end   = params.end   || later.toISOString();
      const top   = params.top || 20;
      const path  = `/me/calendarView?startDateTime=${encodeURIComponent(start)}&endDateTime=${encodeURIComponent(end)}&$top=${top}&$select=id,subject,start,end,location,organizer,isAllDay,bodyPreview&$orderby=start%2FdateTime`;
      const res = await graph(agentId, 'GET', path);
      return { count: res.value?.length, events: res.value };
    },
  },

  {
    name: 'ms_calendar_create_event',
    description: 'Create a new calendar event in the Outlook.com calendar.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        subject:   { type: 'string', description: 'Event title.' },
        start:     { type: 'string', description: 'Start datetime ISO 8601 e.g. "2026-06-20T10:00:00".' },
        end:       { type: 'string', description: 'End datetime ISO 8601.' },
        timezone:  { type: 'string', description: 'IANA timezone e.g. "Asia/Hong_Kong". Default: "Asia/Hong_Kong".' },
        location:  { type: 'string', description: 'Physical or virtual location.' },
        body:      { type: 'string', description: 'Event description/notes.' },
        attendees: { type: 'string', description: 'Comma-separated email addresses to invite.' },
        is_all_day:{ type: 'boolean', description: 'All-day event. Default false.' },
      },
      required: ['subject', 'start', 'end'],
    },
    handler: async (params, agentId) => {
      const tz = params.timezone || 'Asia/Hong_Kong';
      const event = {
        subject: params.subject,
        start:   { dateTime: params.start, timeZone: tz },
        end:     { dateTime: params.end,   timeZone: tz },
        isAllDay: params.is_all_day || false,
        ...(params.location ? { location: { displayName: params.location } } : {}),
        ...(params.body ? { body: { contentType: 'Text', content: params.body } } : {}),
        ...(params.attendees ? {
          attendees: params.attendees.split(',').map(e => ({
            emailAddress: { address: e.trim() },
            type: 'required',
          })),
        } : {}),
      };
      return graph(agentId, 'POST', '/me/events', event);
    },
  },

  {
    name: 'ms_calendar_delete_event',
    description: 'Delete a calendar event by event ID.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: { event_id: { type: 'string', description: 'Event ID from ms_calendar_list_events.' } },
      required: ['event_id'],
    },
    handler: async (params, agentId) => {
      await graph(agentId, 'DELETE', `/me/events/${params.event_id}`);
      return { success: true };
    },
  },

  // ── CONTACTS ──────────────────────────────────────────────────────────────
  {
    name: 'ms_contacts_list',
    description: 'List contacts from the Outlook.com contact book.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        top:    { type: 'number', description: 'Max contacts. Default 50.' },
        filter: { type: 'string', description: 'OData filter e.g. "displayName eq \'John\'"' },
        search: { type: 'string', description: 'Search by name or email.' },
      },
    },
    handler: async (params, agentId) => {
      const top = params.top || 50;
      let path = `/me/contacts?$top=${top}&$select=id,displayName,emailAddresses,mobilePhone,jobTitle,companyName`;
      if (params.filter) path += `&$filter=${encodeURIComponent(params.filter)}`;
      if (params.search) path += `&$search=${encodeURIComponent('"' + params.search + '"')}`;
      const res = await graph(agentId, 'GET', path);
      return { count: res.value?.length, contacts: res.value };
    },
  },

  {
    name: 'ms_contacts_create',
    description: 'Create a new contact in the Outlook.com contact book.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        display_name:  { type: 'string', description: 'Contact full name.' },
        email:         { type: 'string', description: 'Primary email address.' },
        phone:         { type: 'string', description: 'Mobile phone number.' },
        company:       { type: 'string', description: 'Company/organisation name.' },
        job_title:     { type: 'string', description: 'Job title.' },
        notes:         { type: 'string', description: 'Personal notes.' },
      },
      required: ['display_name'],
    },
    handler: async (params, agentId) => {
      const contact = {
        displayName: params.display_name,
        ...(params.email ? { emailAddresses: [{ address: params.email, name: params.display_name }] } : {}),
        ...(params.phone ? { mobilePhone: params.phone } : {}),
        ...(params.company ? { companyName: params.company } : {}),
        ...(params.job_title ? { jobTitle: params.job_title } : {}),
        ...(params.notes ? { personalNotes: params.notes } : {}),
      };
      return graph(agentId, 'POST', '/me/contacts', contact);
    },
  },

  // ── ONEDRIVE ──────────────────────────────────────────────────────────────
  {
    name: 'ms_drive_list_files',
    description: 'List files and folders in OneDrive (5GB free).',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        folder_path: { type: 'string', description: 'Folder path e.g. "/Documents". Defaults to root.' },
        top:         { type: 'number', description: 'Max items. Default 50.' },
      },
    },
    handler: async (params, agentId) => {
      const folder = params.folder_path ? `/root:${params.folder_path}:/children` : '/root/children';
      const top = params.top || 50;
      const res = await graph(agentId, 'GET', `/me/drive${folder}?$top=${top}&$select=id,name,size,lastModifiedDateTime,file,folder,webUrl`);
      return { count: res.value?.length, items: res.value };
    },
  },

  {
    name: 'ms_drive_read_file',
    description: 'Read the text content of a file in OneDrive by its item ID or path.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        item_id:   { type: 'string', description: 'OneDrive item ID from ms_drive_list_files.' },
        file_path: { type: 'string', description: 'Alternatively, the file path e.g. "/Documents/notes.txt".' },
      },
    },
    handler: async (params, agentId) => {
      _guardAgent(agentId);
      const token = await getMsAuth().getAccessToken();
      const endpoint = params.item_id
        ? `/me/drive/items/${params.item_id}/content`
        : `/me/drive/root:${params.file_path}:/content`;
      return new Promise((resolve, reject) => {
        const opts = {
          hostname: 'graph.microsoft.com',
          path:     '/v1.0' + endpoint,
          method:   'GET',
          headers:  { Authorization: `Bearer ${token}`, Accept: 'application/octet-stream' },
        };
        const req = https.request(opts, (res) => {
          let data = '';
          res.on('data', (c) => { data += c; });
          res.on('end', () => {
            if (res.statusCode >= 400) { reject(new Error(`[Graph ${res.statusCode}] ${data}`)); return; }
            resolve({ content: data.slice(0, 8000), length: data.length, truncated: data.length > 8000 });
          });
        });
        req.on('error', reject);
        req.end();
      });
    },
  },

  {
    name: 'ms_drive_create_folder',
    description: 'Create a new folder in OneDrive.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        parent_path: { type: 'string', description: 'Parent folder path e.g. "/Documents". Defaults to root.' },
        folder_name: { type: 'string', description: 'New folder name.' },
      },
      required: ['folder_name'],
    },
    handler: async (params, agentId) => {
      const parent = params.parent_path ? `root:${params.parent_path}:` : 'root';
      return graph(agentId, 'POST', `/me/drive/${parent}/children`, {
        name: params.folder_name,
        folder: {},
        '@microsoft.graph.conflictBehavior': 'rename',
      });
    },
  },

  // ── TO-DO ─────────────────────────────────────────────────────────────────
  {
    name: 'ms_todo_list_tasks',
    description: 'List Microsoft To-Do tasks. Returns all task lists and their tasks.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        list_id: { type: 'string', description: 'Task list ID. If omitted, returns tasks from all lists.' },
        filter:  { type: 'string', description: 'OData filter e.g. "status eq \'notStarted\'"' },
      },
    },
    handler: async (params, agentId) => {
      throw new Error('[msTools] Microsoft To-Do (Tasks API) is not supported for personal Microsoft accounts (Hotmail/Outlook.com). Use Notion tasks or Microsoft Planner via a work account instead.');
    },
  },

  {
    name: 'ms_todo_create_task',
    description: 'Create a new task in Microsoft To-Do.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        title:       { type: 'string', description: 'Task title.' },
        list_id:     { type: 'string', description: 'Task list ID. Uses the default Tasks list if omitted.' },
        due_date:    { type: 'string', description: 'Due date ISO 8601 e.g. "2026-06-20".' },
        importance:  { type: 'string', description: '"low", "normal", or "high". Default: "normal".' },
        notes:       { type: 'string', description: 'Task body/notes.' },
      },
      required: ['title'],
    },
    handler: async (params, agentId) => {
      throw new Error('[msTools] Microsoft To-Do (Tasks API) is not supported for personal Microsoft accounts (Hotmail/Outlook.com). Use Notion tasks or Microsoft Planner via a work account instead.');
    },
  },

  {
    name: 'ms_todo_complete_task',
    description: 'Mark a Microsoft To-Do task as completed.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        list_id: { type: 'string', description: 'Task list ID.' },
        task_id: { type: 'string', description: 'Task ID from ms_todo_list_tasks.' },
      },
      required: ['list_id', 'task_id'],
    },
    handler: async (params, agentId) => {
      return graph(agentId, 'PATCH', `/me/todo/lists/${params.list_id}/tasks/${params.task_id}`, {
        status: 'completed',
        completedDateTime: { dateTime: new Date().toISOString(), timeZone: 'UTC' },
      });
    },
  },

  // ── ONENOTE ───────────────────────────────────────────────────────────────
  {
    name: 'ms_onenote_list_notebooks',
    description: 'List OneNote notebooks.',
    permission: 'auto',
    input_schema: { type: 'object', properties: {} },
    handler: async (params, agentId) => {
      const res = await graph(agentId, 'GET', '/me/onenote/notebooks?$select=id,displayName,createdDateTime,lastModifiedDateTime');
      return { notebooks: res.value };
    },
  },

  {
    name: 'ms_onenote_list_pages',
    description: 'List pages in a OneNote section or all notebooks.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        section_id: { type: 'string', description: 'Section ID to list pages from. If omitted, returns recent pages from all sections.' },
        top:        { type: 'number', description: 'Max pages. Default 20.' },
      },
    },
    handler: async (params, agentId) => {
      const top = params.top || 20;
      const path = params.section_id
        ? `/me/onenote/sections/${params.section_id}/pages?$top=${top}&$select=id,title,createdDateTime,lastModifiedDateTime,contentUrl`
        : `/me/onenote/pages?$top=${top}&$select=id,title,createdDateTime,lastModifiedDateTime,parentSection`;
      const res = await graph(agentId, 'GET', path);
      return { count: res.value?.length, pages: res.value };
    },
  },

  {
    name: 'ms_onenote_create_page',
    description: 'Create a new OneNote page with HTML content.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        section_id: { type: 'string', description: 'Section ID to create the page in.' },
        title:      { type: 'string', description: 'Page title.' },
        content:    { type: 'string', description: 'Page content as plain text or simple HTML.' },
      },
      required: ['section_id', 'title', 'content'],
    },
    handler: async (params, agentId) => {
      _guardAgent(agentId);
      const token = await getMsAuth().getAccessToken();
      const html = `<html><head><title>${params.title}</title></head><body><p>${params.content.replace(/\n/g, '</p><p>')}</p></body></html>`;
      return new Promise((resolve, reject) => {
        const postData = Buffer.from(html);
        const opts = {
          hostname: 'graph.microsoft.com',
          path:     `/v1.0/me/onenote/sections/${params.section_id}/pages`,
          method:   'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'text/html',
            'Content-Length': postData.length,
          },
        };
        const req = https.request(opts, (res) => {
          let data = '';
          res.on('data', (c) => { data += c; });
          res.on('end', () => {
            try { resolve(JSON.parse(data)); } catch (e) { resolve({ success: true, raw: data.slice(0, 200) }); }
          });
        });
        req.on('error', reject);
        req.write(postData);
        req.end();
      });
    },
  },

];

module.exports = { MS_TOOL_DEFS };
