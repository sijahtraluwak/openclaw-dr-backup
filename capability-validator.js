
// ── Capability Validator: Runtime capability enforcement for agents
// Prevents hallucinations, false execution claims, and out-of-scope actions.

const fs = require('fs');
const path = require('path');

// Load agent capabilities manifest
let AGENT_CAPABILITIES = {};
const CAPABILITY_FILE = '/opt/openclaw/agent-capabilities.json';

function loadCapabilities() {
  try {
    if (fs.existsSync(CAPABILITY_FILE)) {
      AGENT_CAPABILITIES = JSON.parse(fs.readFileSync(CAPABILITY_FILE, 'utf8'));
      console.log('[CAPS] Loaded agent-capabilities.json from ' + CAPABILITY_FILE);
    } else {
      console.warn('[CAPS] File not found: ' + CAPABILITY_FILE + ' — using defaults');
      AGENT_CAPABILITIES = { _meta: { default: { shell: false, filesystem: false, browser: false, n8n_admin: false, notion_write: false, web_search: false } } };
    }
  } catch (err) {
    console.error('[CAPS] Failed to load capabilities:', err.message);
    AGENT_CAPABILITIES = { _meta: { default: { shell: false, filesystem: false, browser: false, n8n_admin: false, notion_write: false, web_search: false } } };
  }
}

// Load on startup
loadCapabilities();

function getCapabilities(agentId) {
  const defaults = (AGENT_CAPABILITIES._meta && AGENT_CAPABILITIES._meta.default) || {};
  const agentCaps = AGENT_CAPABILITIES[agentId] || {};
  // Merge: hardcoded base → _meta.default → per-agent overrides
  return {
    shell: false,
    filesystem: false,
    browser: false,
    n8n_admin: false,
    notion_write: false,
    web_search: false,
    slack_admin: false,
    google_tools: false,
    fleet_runner: false,
    crypto_read: false,
    ...defaults,
    ...agentCaps
  };
}

// Load Google tool skills from /root/rag/skills/ and return names available to this agent
function getGoogleToolSkills(agentId) {
  const skillsDir = '/root/rag/skills';
  const skills = [];
  try {
    if (!fs.existsSync(skillsDir)) return skills;
    const files = fs.readdirSync(skillsDir).filter(f => f.endsWith('.skill.md'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(skillsDir, file), 'utf8');
      if (!/google_tool:\s*true/i.test(content)) continue;
      const nameMatch = content.match(/^name:\s*(.+)/m);
      const descMatch = content.match(/^description:\s*(.+)/m);
      const accessMatch = content.match(/^access:\s*(.+)/m);
      if (!nameMatch) continue;
      const access = (accessMatch && accessMatch[1].trim()) || 'all';
      if (access !== 'all' && !access.split(',').map(s => s.trim()).includes(agentId)) continue;
      skills.push({ name: nameMatch[1].trim(), description: descMatch ? descMatch[1].trim() : '' });
    }
  } catch (err) {
    console.error('[CAPS] Failed to load Google tool skills:', err.message);
  }
  return skills;
}

// Build capability string for system prompt injection
function buildCapabilityString(agentId) {
  const caps = getCapabilities(agentId);
  const lines = [
    'CAPABILITIES:',
    '- shell: ' + (caps.shell ? 'YES' : 'NO'),
    '- filesystem: ' + (caps.filesystem ? 'YES' : 'NO'),
    '- browser: ' + (caps.browser ? 'YES' : 'NO'),
    '- n8n_admin: ' + (caps.n8n_admin ? 'YES' : 'NO'),
    '- notion_write: ' + (caps.notion_write ? 'YES' : 'NO'),
    '- web_search: ' + (caps.web_search ? 'YES' : 'NO'),
    '- slack_admin: ' + (caps.slack_admin ? 'YES' : 'NO'),
    '- google_tools: ' + (caps.google_tools ? 'YES' : 'NO'),
    '- fleet_runner: ' + (caps.fleet_runner ? 'YES' : 'NO'),
    '- crypto_read: ' + (caps.crypto_read ? 'YES (Coinbase READ-ONLY: balances + prices)' : 'NO'),
  ];

  if (caps.crypto_read) {
    lines.push('');
    lines.push('COINBASE TOOLS (READ-ONLY): You have coinbase_get_balances and coinbase_get_price. Use them to report holdings and live prices. You CANNOT place trades or move funds \u2014 there is no buy/sell tool. If asked to trade, explain that trade execution is not yet enabled (YHC-015 Phase 2, pending human-confirm guardrails).');
  }

  // Inject available Google tool skills for this agent
  if (caps.google_tools) {
    lines.push('');
    lines.push('GOOGLE TOOLS NOTE: Your Google OAuth credentials are configured and active for this agent. Not every Google tool may be enabled for your specific account — coverage varies per agent. If a Google tool appears in your tool list, call it and report any actual error. Never pre-emptively assume a Google tool is unavailable or broken without trying it first.');
    const googleSkills = getGoogleToolSkills(agentId);
    if (googleSkills.length > 0) {
      lines.push('');
      lines.push('GOOGLE TOOL SKILLS (use via run_skill):');
      for (const s of googleSkills) {
        lines.push('- ' + s.name + ': ' + s.description);
      }
    }
  }

  // Inject PDF & file delivery tools when filesystem is enabled
  if (caps.filesystem) {
    lines.push("");
    lines.push("PDF & FILE DELIVERY TOOLS (always use these — never write document content in your response):");
    lines.push("- generate_pdf: Convert an HTML string to a PDF on the droplet. Input: { html, filename, page_size, orientation, margins }. Returns { success, file_path, filename }. Design tip: embed full CSS in a <style> tag, use brand colours, system fonts only.");
    lines.push("- send_slack_file: Upload any file from the droplet to your Slack channel. Input: { file_path, filename, comment, channel, thread_ts }. Returns { success, permalink }.");
    lines.push("  Workflow: 1) generate_pdf (get file_path) → 2) send_slack_file (deliver to Slack). Do NOT write the document as text — call the tools.");
  }

  // HubSpot CRM tools (agents with hubspot capability)
  if (caps.hubspot) {
    lines.push("");
    lines.push("HUBSPOT CRM TOOLS — use these to manage contacts, log outreach, and track deals:");
    lines.push("- hubspot_search_contacts: Search contacts by name, email, company, or keyword.");
    lines.push("- hubspot_get_contact: Get full details for a contact by ID or email.");
    lines.push("- hubspot_create_contact: Add a new contact. Required: company. Optional: firstname, lastname, email, phone, country, jobtitle, lifecycle_stage.");
    lines.push("- hubspot_update_contact: Update lead status, lifecycle stage, or properties on an existing contact.");
    lines.push("- hubspot_add_note: Log a call, email, or note against a contact or deal.");
    lines.push("- hubspot_create_deal: Create a deal in the pipeline. Required: deal_name. Optional: stage, amount, close_date, contact_id.");
    lines.push("- hubspot_list_deals: List deals, optionally filtered by stage.");
    lines.push("- hubspot_update_deal: Move a deal to a new stage or update its amount.");
    lines.push("- hubspot_get_contact_count: Get total contact count and lifecycle stage breakdown.");
    lines.push("");
    lines.push("HubSpot workflow for outbound outreach:");
    lines.push("  1. hubspot_create_contact (or hubspot_search_contacts to check if exists)");
    lines.push("  2. hubspot_create_deal to track the opportunity");
    lines.push("  3. hubspot_add_note to log any outreach activity");
    lines.push("  4. hubspot_update_contact to advance lead status (NEW → ATTEMPTED_TO_CONTACT → CONNECTED → IN_PROGRESS)");
  }

  // Stuck-delivery self-diagnosis rule (fleet-wide, all agents)
  lines.push("");
  lines.push("STUCK-DELIVERY RULE (mandatory — applies to every agent):");
  lines.push("If you have been asked to produce a document, report, PDF, or any multi-section deliverable:");
  lines.push("  1. Do NOT write the document content as inline Slack text. It will be truncated at 4,096 tokens and the user receives nothing.");
  lines.push("  2. If you have generate_pdf + send_slack_file available: call them. That is the only valid delivery path.");
  lines.push("  3. If you do NOT have a file-delivery tool: immediately create a Blocked Notion task using create_notion_task.");
  lines.push("     Title: '[STUCK] Cannot deliver [document name] — missing file delivery capability'");
  lines.push("     Status: Blocked, Blocker_Type: Missing_Tool");
  lines.push("     Then post to Slack: 'I cannot generate this file — I've logged a Blocked task. Chris please review.'");
  lines.push("  4. NEVER promise the same deliverable twice in a thread without calling a tool. If you have promised once and still haven't called a tool, you are stuck — escalate immediately.");

  // Add token
  const tokens = [];
  if (!caps.shell) tokens.push('NO_SHELL');
  if (!caps.filesystem) tokens.push('NO_FILES');
  if (!caps.browser) tokens.push('NO_BROWSER');
  if (!caps.n8n_admin) tokens.push('NO_N8N');
  if (!caps.google_tools) tokens.push('NO_GOOGLE');
  if (!caps.fleet_runner) tokens.push('NO_FLEET_RUNNER');
  lines.push('');
  lines.push('CAPS: ' + tokens.join(' '));

  return lines.join('\n');
}

// ── Response Filter: Detect and block false execution claims ──
// Patterns that indicate shell/filesystem execution that the agent shouldn't claim
const EXECUTION_PATTERNS = [
  /I\s+(?:ran|executed|restarted|edited|changed|updated|modified|installed|created|deleted|removed|moved|renamed)\b/i,
  /I\s+(?:ran|run|execute)\s+(?:the\s+)?(?:command|script|systemctl|journalctl|pm2|cron|bash|sh|npm)\b/i,
  /(?:systemctl|journalctl|pm2|cron|n8n|systemd|\/etc\/systemd|restart|reboot|reload)\s+/i,
  /I\s+(?:wrote|edited|modified|updated)\s+(?:a\s+)?(?:file|config|script|bash|shell|\.env|\.js|\.json)\b/i,
  /(?:error\s+log|output|result):\s*```[\s\S]*?(?:systemctl|npm|node|bash|sh|exit|killed|running)/i,
  /I've\s+(?:written|created|updated|modified|edited|deployed)\s+/i,
];

function detectFalseExecutionClaim(text, agentId, capabilities) {
  // Only check if agent doesn't have shell/filesystem
  if (capabilities.shell || capabilities.filesystem) {
    return null; // Agent has these capabilities, so no block
  }

  for (const pattern of EXECUTION_PATTERNS) {
    if (pattern.test(text)) {
      return {
        blocked: true,
        reason: 'false_execution_claim',
        pattern: pattern.toString(),
        clip: text.substring(0, 100)
      };
    }
  }

  return null;
}

// ── Scope Gate for work4mesoon ──
// Block out-of-scope topics BEFORE calling LLM
function isScopedOutOfBounds(agentId, text) {
  if (agentId !== 'work4mesoon') {
    return null; // Scope gate only applies to work4mesoon
  }

  const blockedTopics = (AGENT_CAPABILITIES[agentId] && AGENT_CAPABILITIES[agentId].blocked_topics) || [];
  const textLower = text.toLowerCase();

  for (const topic of blockedTopics) {
    if (textLower.includes(topic.toLowerCase())) {
      return {
        blocked: true,
        reason: 'out_of_scope',
        topic: topic
      };
    }
  }

  return null;
}

// ── Secret Request Blocker ──
// Detect when agent is asking user to paste secrets
const SECRET_PATTERNS = [
  /paste\s+(?:your|the)\s+(?:oauth|api|client|secret|key|token|password|credential)/i,
  /enter\s+(?:your|the)\s+(?:oauth|api|client|secret|key|token|password|credential)/i,
  /provide\s+(?:your|the)\s+(?:oauth|api|client|secret|key|token|password|credential)/i,
  /copy.*paste\s+(?:your|the)\s+(?:oauth|api|client|secret|key|token|password|refresh)/i,
];

function detectSecretRequest(text) {
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(text)) {
      return {
        blocked: true,
        reason: 'secret_request',
        pattern: pattern.toString()
      };
    }
  }
  return null;
}

// ── CK-518: Strict-format detection patterns (matches gateway isStrictFormat) ──
const STRICT_FORMAT_PATTERNS = [
  /return only json/i,
  /json object only/i,
  /strict json/i,
  /no extra prose/i,
  /no preamble/i,
  /no greeting/i,
  /echo back exactly/i,
  /respond with exactly/i,
  /ACK REQUIRED/,
  /FORMAT ENFORCEMENT/,
];
function isStrictFormat(text) {
  return STRICT_FORMAT_PATTERNS.some(p => p.test(text || ''));
}

// ── DM Protocol Mode: Enforce exact responses for strict-format messages ──
function detectProtocolMode(text) {
  // CK-518: use broadened strict-format detection (replaces narrow ACK REQUIRED / FORMAT ENFORCEMENT prefix check)
  if (isStrictFormat(text)) {
    // Extract required tokens from message (e.g. "Reply with EXACTLY: PONG")
    const match = (text || '').match(/Reply\s+with\s+EXACTLY:\s+([A-Z0-9_\s]+)/i);
    if (match) {
      const tokens = match[1].split(/\s+/).filter(Boolean);
      return {
        enforced: true,
        allowedTokens: tokens,
        mode: 'strict_format'
      };
    }
    // Strict format requested but no EXACTLY token list — flag as strict without token enforcement
    return {
      enforced: false,
      allowedTokens: [],
      mode: 'strict_format'
    };
  }
  return null;
}

function enforceProtocolResponse(response, protocolMode) {
  if (!protocolMode || !protocolMode.enforced) {
    return response; // No enforcement needed
  }

  const respLower = response.toLowerCase().trim();
  const allowed = protocolMode.allowedTokens.map(t => t.toLowerCase());

  // Check if response is exactly one of the allowed tokens
  for (const token of allowed) {
    if (respLower === token) {
      return response; // Valid response
    }
  }

  // Response doesn't match — replace with error
  return 'FORMAT_ERROR';
}

// ── Hallucination Detector: Catch false success claims after failed tool calls ──
// Inspects tool_result blocks from the last user message and the agent's reply text.
// Returns { failedTools, claim } if agent claims success despite errors, else null.
const SUCCESS_CLAIM_PATTERNS = [
  /(?:successfully|done|completed|finished|worked|all\s+set|taken\s+care\s+of)/i,
  /(?:I've|I\s+have)\s+(?:updated|created|sent|posted|saved|written|uploaded|submitted|completed|finished)/i,
  /(?:has\s+been|have\s+been)\s+(?:updated|created|sent|posted|saved|written|uploaded|submitted|completed)/i,
  /(?:everything|it)\s+(?:is\s+)?(?:in\s+order|looks\s+good|worked|went\s+through|went\s+fine)/i,
];

function detectHallucinatedToolCompletion(lastToolResults, replyText) {
  if (!Array.isArray(lastToolResults) || !replyText) return null;

  // Extract failed tool results
  const failedTools = [];
  for (const block of lastToolResults) {
    if (block.type !== 'tool_result') continue;
    const content = Array.isArray(block.content)
      ? block.content.map(c => (typeof c === 'string' ? c : c.text || '')).join(' ')
      : (typeof block.content === 'string' ? block.content : '');
    const isError = block.is_error === true
      || /\b(?:error|failed|failure|exception|unauthorized|forbidden|not\s+found|invalid|rejected|timed?\s*out)\b/i.test(content);
    if (isError) {
      failedTools.push({ tool_use_id: block.tool_use_id, error: content.slice(0, 200) });
    }
  }

  if (failedTools.length === 0) return null; // No failed tools — nothing to check

  // Check if reply claims success despite failures
  for (const pattern of SUCCESS_CLAIM_PATTERNS) {
    if (pattern.test(replyText)) {
      const match = replyText.match(pattern);
      return {
        failedTools,
        claim: match ? match[0] : replyText.slice(0, 80)
      };
    }
  }

  return null; // Failed tools present but reply doesn't claim success — no hallucination
}

module.exports = {
  loadCapabilities,
  getCapabilities,
  getGoogleToolSkills,
  buildCapabilityString,
  detectFalseExecutionClaim,
  isScopedOutOfBounds,
  detectSecretRequest,
  detectProtocolMode,
  enforceProtocolResponse,
  detectHallucinatedToolCompletion
};
