// ── Global crash guards (Node v22 kills on unhandled rejection without these) ──
process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err.message, err.stack);
  // Alert fires before dotenv loads, so read token directly
  const tok = process.env.SLACK_CRANSFORD_BOT_TOKEN;
  if (tok) fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok },
    body: JSON.stringify({ channel: 'C0AP3KPBWEB', text: ':skull:  *agent-router uncaughtException*\n• Error: `' + err.message.slice(0, 300) + '`\n• Fix: `pm2 logs agent-router --lines 40`' }),
  }).catch(() => {});
});
process.on('unhandledRejection', (reason) => {
  const msg = reason && reason.message ? reason.message : String(reason);
  console.error('[UNHANDLED REJECTION]', msg);
  const tok = process.env.SLACK_CRANSFORD_BOT_TOKEN;
  if (tok) fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok },
    body: JSON.stringify({ channel: 'C0AP3KPBWEB', text: ':skull:  *agent-router unhandledRejection*\n• Reason: `' + msg.slice(0, 300) + '`\n• Fix: `pm2 logs agent-router --lines 40`' }),
  }).catch(() => {});
});

require('dotenv').config({ path: '/root/.env' });
if (!process.env.NOTION_TOKEN) console.error('[STARTUP] WARNING: NOTION_TOKEN not loaded — check /root/.env');
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const fs = require('fs');
const path = require('path');
const fleetConfig    = require('./lib/fleet-config');    // CK-HEALTH: central fleet config
const heartbeatWriter = require('./lib/heartbeat-writer'); // CK-HEALTH: passive heartbeat
const { TOOL_DEFINITIONS, TOOL_PERMISSIONS, executeTool } = require('./tools');
const { logCost: logCostToFile } = require("./cost-trace-logger");
const capValidator = require('./capability-validator');
const { buildSystemPrompt } = require('./buildSystemPrompt');
const costAlerts = require('./slack-cost-alerts'); // CK-FLEET-COST-002 Slack alerting
const { writeCheckpoint, readCheckpoint, inferTaskId } = require('./checkpoint');
const { compactThread, compileCompactionTemplate, detectScopeViolation, parseCheckpointTag, extractCheckpointFromResponse } = require('./contextCompactor');
const approvalBinding = require('./approvalBinding');
// CK-512: Rate limiting & cost alerts (kill switch handled by CK-517)
const rateLimiter = require('./rateLimiter');
// CK-610: Audit logger — initialized once, used throughout request lifecycle
const { auditLogger } = require('./audit-logger');
auditLogger.init();
// CK-756: Integrity gates
const { loadContextGate, buildDecisionsBlock, appendDecision, logGate } = require("./lib/integrity-gates");
// CK-756: Preflight gates at startup
const preflight = require("/opt/openclaw/scripts/preflight-integrity-check");
// CK-607: Cross-agent communications layer
const crossAgentComms = require('./cross-agent-comms');
const { sendRouterErrorAlert } = require('./router-error-alert');
// PCT-GFIX-001: Stuck-loop detector — per-thread in-memory state, resets on restart
const stuckLoopState = new Map(); // key: `${agentId}:${thread_ts}` → { stuckRound }
// GSTACK Ph1-T3: GBrain pilot integration (cransford only)
const gbrain = require('./lib/gbrain-client');
// GSTACK Ph2-T18: Context-restore on startup
const { restoreAll: contextRestoreAll } = require("/root/gstack/context-restore/index.cjs");

const OpenAI = require('openai');
const openrouterClient = new OpenAI({
  apiKey: process.env.OPENROUTER_API_KEY,
  baseURL: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
});

const app = express();
app.use(express.json({ limit: '50mb' }));

// ── CK-2233: Model pricing map (USD per token) ──────────────────────────────
const MODEL_PRICING = {
  "claude-sonnet-4-6":          { input: 3.00 / 1e6, output: 15.00 / 1e6 },
  "claude-sonnet-4-5-20250514": { input: 3.00 / 1e6, output: 15.00 / 1e6 },
  "claude-haiku-4-5-20251001":  { input: 0.80 / 1e6, output: 4.00 / 1e6 },
  "claude-haiku-4-5":           { input: 0.80 / 1e6, output: 4.00 / 1e6 },
  "claude-opus-4-6":            { input: 15.00 / 1e6, output: 75.00 / 1e6 },
};
// ── OC-030: Fleet-wide execution policy (replaces AGENT_MODEL_MAP + bespoke vars) ─
const execPolicy = require('./execution-policy');
// Convenience shims — keep existing callsites working
function getAgentModel(agentId) { return execPolicy.getModel(agentId); }
const DEFAULT_MODEL = execPolicy.getDefaultModel();
const HAIKU_FALLBACK_ENABLED = true; // now controlled per-agent via policy

function calculateCostUsd(usage, model) {
  if (!usage) return 0;
  const p = MODEL_PRICING[model] || MODEL_PRICING["claude-sonnet-4-6"];
  const inputCost  = (usage.input_tokens || 0) * p.input;
  const outputCost = (usage.output_tokens || 0) * p.output;
  // Prompt-cache tokens are priced differently: reads at 10%, writes at 125%
  const cacheReadCost  = (usage.cache_read_input_tokens || 0)    * p.input * 0.10;
  const cacheWriteCost = (usage.cache_creation_input_tokens || 0) * p.input * 1.25;
  return inputCost + outputCost + cacheReadCost + cacheWriteCost;
}
// ── CK-2234: PAPERCLIP-BUDGET-1 — Fanout governance config + per-day ledger ─────────
const FANOUT_CONFIG = {
  disabled:          (process.env.FANOUT_DISABLED || '').toLowerCase() === 'true',
  maxChildren:       parseInt(process.env.FANOUT_MAX_CHILDREN        || '3',     10),
  maxConcurrency:    parseInt(process.env.FANOUT_MAX_CONCURRENCY      || '2',     10),
  perChildTimeoutMs: parseInt(process.env.FANOUT_PER_CHILD_TIMEOUT_MS || '25000', 10),
  maxCostUsd:        parseFloat(process.env.FANOUT_MAX_COST_USD       || '0.20'),
};
console.log('[CK-2234] FANOUT_CONFIG loaded:', JSON.stringify(FANOUT_CONFIG));

// Per-day per-agent cost ledger — in-memory, O(1), noon HKT (04:00 UTC) reset
const _fanoutLedger = {};
function _hktDayKey() {
  return new Date(Date.now() - 14400000).toISOString().slice(0, 10);
}
function _msUntilNextHktNoon() {
  var now  = Date.now();
  var d    = new Date(now);
  // Noon HKT = 04:00 UTC
  var next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 4, 0, 0, 0));
  if (now >= next.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now;
}
let _ledgerDate = _hktDayKey();

function _resetLedgerIfNewDay() {
  const today = _hktDayKey();
  if (today !== _ledgerDate) {
    Object.keys(_fanoutLedger).forEach(function(k) { if (k !== today) delete _fanoutLedger[k]; });
    _ledgerDate = today;
  }
  return today;
}

function ledgerRecord(agentId, costUsd, fanoutChildren) {
  const today = _resetLedgerIfNewDay();
  if (!_fanoutLedger[today]) {
    _fanoutLedger[today] = { global: { totalSpend: 0 }, perAgent: {} };
  }
  const entry = _fanoutLedger[today];
  entry.global.totalSpend = parseFloat((entry.global.totalSpend + costUsd).toFixed(6));
  if (!entry.perAgent[agentId]) {
    entry.perAgent[agentId] = { spend: 0, requestCount: 0, fanoutChildren: 0 };
  }
  entry.perAgent[agentId].spend = parseFloat((entry.perAgent[agentId].spend + costUsd).toFixed(6));
  entry.perAgent[agentId].requestCount++;
  entry.perAgent[agentId].fanoutChildren += (fanoutChildren || 0);
}

function getLedgerSnapshot() {
  _resetLedgerIfNewDay();
  const today = _ledgerDate;
  const entry = _fanoutLedger[today];
  if (!entry) return [];
  return Object.keys(entry.perAgent).map(function(aid) {
    const d = entry.perAgent[aid];
    return { date: today, agent_id: aid, request_count: d.requestCount, total_cost_usd: d.spend, fanout_children_executed: d.fanoutChildren };
  });
}

function getLedgerForAgent(agentId) {
  const today = _resetLedgerIfNewDay();
  const entry = _fanoutLedger[today];
  if (!entry || !entry.perAgent[agentId]) return null;
  const d = entry.perAgent[agentId];
  return { date: today, agent_id: agentId, request_count: d.requestCount, total_cost_usd: d.spend, fanout_children_executed: d.fanoutChildren };
}

function buildFanoutReceipt(agentId, costUsd, opts) {
  const agentLedger  = getLedgerForAgent(agentId);
  const _dailyBudget = getAgentDailyBudget(agentId);
  const _spentToday  = agentLedger ? agentLedger.total_cost_usd : 0;
  return {
    fanout_requested:      opts.fanout_requested      || 0,
    fanout_executed:       opts.fanout_executed        || 0,
    fanout_blocked_reason: opts.fanout_blocked_reason  || null,
    budget_snapshot: {
      per_request_max_cost_usd:         FANOUT_CONFIG.maxCostUsd,
      estimated_per_request_cost_usd:   parseFloat(costUsd.toFixed(6)),
      agent_daily_budget_usd:           _dailyBudget,
      agent_daily_total_usd:            _spentToday,
      agent_daily_remaining_usd:        parseFloat(Math.max(0, _dailyBudget - _spentToday).toFixed(6)),
      agent_daily_request_count:        agentLedger ? agentLedger.request_count : 0,
      budget_threshold:                 opts._budgetThreshold || null,
    },
  };
}

// CK-2233: Helper — every successful agent response MUST go through this
function finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, payload, stopReason, toolRounds, fanoutOpts) { // CK-2234: fanoutOpts added (backward-compat: undefined = no fanout)
  const costUsd = calculateCostUsd(totalUsage, modelUsed || 'claude-sonnet-4-6');
  const _cacheR = totalUsage.cache_read_input_tokens || 0;
  const _cacheW = totalUsage.cache_creation_input_tokens || 0;
  const _cacheNote = (_cacheR || _cacheW) ? ` cache_read=${_cacheR} cache_write=${_cacheW}` : '';
  console.log(`[${agentId}] COST: ${totalUsage.input_tokens}in + ${totalUsage.output_tokens}out = ${costUsd.toFixed(6)} (${modelUsed})${_cacheNote}`);
  rateLimiter.recordTaskOutcome(agentId, { success: true, cost_usd: costUsd });
  heartbeatWriter.write(agentId); // CK-HEALTH: stamp agent online on every successful response
  const _execMeta = {
    cache_hits:          0,
    summarisation_count: 0,
    context_checkpoints: 0,
    retries:             0,
    polling_rounds:      0,
    experiment_id:       null, // opts not in scope — fixed (notion_upload_image crash)
    experiment_group:    null, // opts not in scope — fixed (notion_upload_image crash)
  };
  writeCostTrace(agentId, totalUsage, modelUsed, costUsd, stopReason, toolRounds, _execMeta);
  // CK-2234: Record in per-day per-agent ledger
  ledgerRecord(agentId, costUsd, fanoutOpts ? (fanoutOpts.fanout_executed || 0) : 0);
  // CK-2234: Attach fanout receipt to every successful response
  if (payload) payload.receipt = buildFanoutReceipt(agentId, costUsd, fanoutOpts || {});
  // CK-2234 Phase B: Attach child results to response if fanout executed
  if (fanoutOpts && fanoutOpts._childrenResults && fanoutOpts._childrenResults.length > 0) {
    if (payload) payload.fanout_children = fanoutOpts._childrenResults;
  }
  // CK-PAPERCLIP: Append cost footer to response
  // Guard: strip any pre-existing footer first (prevents double footer if
  // the response text already contains one from a prior turn in history).
  if (payload && typeof payload.text === "string") {
    payload.text = payload.text.replace(/\n\n\uD83D\uDCB0[^\n]*/g, '').trimEnd();
  }
  if (payload && typeof payload.text === "string" && costUsd > 0) {
    var _in  = (totalUsage.input_tokens  || 0).toLocaleString();
    var _out = (totalUsage.output_tokens || 0).toLocaleString();
    payload.text += "\n\n" + String.fromCodePoint(0x1F4B0) + " $" + costUsd.toFixed(4) + " | " + _in + " in / " + _out + " out | " + (modelUsed || "claude-sonnet-4-6");
  }
  // Append cost context block when Block Kit blocks are present
  if (payload && payload.blocks && Array.isArray(payload.blocks) && costUsd > 0) {
    var _inTk  = (totalUsage.input_tokens  || 0).toLocaleString();
    var _outTk = (totalUsage.output_tokens || 0).toLocaleString();
    payload.blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: '💰 $' + costUsd.toFixed(4) + ' | ' + _inTk + ' in / ' + _outTk + ' out | ' + (modelUsed || 'claude-sonnet-4-6') }]
    });
  }
  return res.json(payload);
}
// ── CK-2235: Notion cost trace log ──────────────────────────────────────────
const COST_TRACE_DB = '36028547-eaa7-813c-8d26-d0fd29c9f575';
function writeCostTrace(agentId, totalUsage, modelUsed, costUsd, stopReason, toolRounds) {
  const ts = new Date().toISOString();
  logCostToFile(agentId, totalUsage, modelUsed, costUsd, stopReason, toolRounds);
  const body = {
    parent: { database_id: COST_TRACE_DB },
    properties: {
      "Request":      { title: [{ text: { content: agentId + ' @ ' + ts.slice(11, 19) } }] },
      "Agent":        { rich_text: [{ text: { content: agentId } }] },
      "Model":        { rich_text: [{ text: { content: modelUsed || 'claude-sonnet-4-6' } }] },
      "Input Tokens": { number: totalUsage.input_tokens || 0 },
      "Output Tokens":{ number: totalUsage.output_tokens || 0 },
      "Cost USD":     { number: parseFloat(costUsd.toFixed(6)) },
      "Tool Rounds":  { number: toolRounds || 0 },
      "Stop Reason":  { rich_text: [{ text: { content: stopReason || 'end_turn' } }] },
      "Timestamp":    { date: { start: ts } }
    }
  };
  fetch('https://api.notion.com/v1/pages', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + process.env.NOTION_TOKEN,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  })
  .then(r => { if (!r.ok) return r.text().then(t => console.error('[COST_TRACE] Notion write failed:', r.status, t.slice(0, 200))); })
  .catch(e => console.error('[COST_TRACE] Notion write error:', e.message));
}


const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// ── CK-2234 Phase B: Fanout executor + daily budget enforcement ─────────────
const { BUDGET_CONFIG, TIER_CONFIG, GLOBAL_DAILY_CAP, getAgentTier,
        getAgentDailyBudget, setAgentBudget, buildBlockedReceipt, executeFanout,
        getAgentMaxToolRounds,
        maybeSummariseToolResult, compressConversationHistoryIfNeeded } = require('./fanout-executor')({
  client,
  FANOUT_CONFIG,
  calculateCostUsd,
  ledgerRecord,
  getLedgerForAgent,
});

// ── Notion write scope whitelist ──────────────────────────────────────────────
// Each agent may only write to its own Notion workspace page.
// Last updated: 2026-03-25 — added 25 sub-agents; dolphins → dolphinsintuition
const NOTION_WRITE_WHITELIST = {
  "legaltoolclaw":  "37528547-eaa7-815a-b654-d9236726b251", // LegalTOOL.IO hub (CK self-fix)
  "golftoolclaw":   "37928547-eaa7-8141-b78f-dc40d1d11755", // GolfTOOL.IO hub (CK-2601 2026-06-08)
  "investor":       "38528547-eaa7-819b-9e8d-ce10ea4562bd", // Investor hub — GBrain canary Batch 1 (2026-06-20)
  // ── Original 26 CEO agents ──────────────────────────────────────────────────
  "14thecube":      "32728547-eaa7-819b-b8ef-e733a65df2e9",
  "theargameclaw":  "32728547-eaa7-81a5-8d09-f187ff942b1a",
  "theargame":      "32728547-eaa7-81a5-8d09-f187ff942b1a", // alias — Slack routes as theargame, canonical key is theargameclaw
  "ballsandbikes":  "32728547-eaa7-816d-8d7e-e1723ec3187e",
  "boxingtool":     "32728547-eaa7-8159-bf64-fc56ffd3aed8",
  "brainintuition": "32728547-eaa7-818b-ace4-c18142e8fc1c",
  "contrapreneurs": "32728547-eaa7-815a-b0f7-cacf11b09651",
  "cransford":      "32728547-eaa7-81d4-8243-c88a29e9cae8",
  "dolphins":          "32728547-eaa7-81a8-97b1-fccdd216f6d2", // disk dir = dolphins (NOT renamed)
  "elobabe":        "32728547-eaa7-8165-9758-c23acf9af991",
  "fractalhomes":   "32728547-eaa7-812c-b0a8-e47585f452dd",
  "holodive":       "32728547-eaa7-811a-84f6-deb3f414eb60",
  "hotmail":        "32728547-eaa7-81a8-b67d-f7b937b5a6bb",
  "lifescan":       "32728547-eaa7-8166-ac2e-fdce8086479f",
  "livingart":      "32728547-eaa7-818d-9f93-edb7a5773178",
  "lovecats":       "32728547-eaa7-8140-bd6f-c21834a596ed",
  "lovecatsclaw":   "36028547-eaa7-8157-9cd5-ccececc314bb",
  "myprivacytool":  "32728547-eaa7-814f-8c50-c123236e6bd0",
  "nowtrax":        "32728547-eaa7-812c-907f-e8b6ab9f23df",
  "rusutsu":        "32728547-eaa7-819e-9b89-f5bec12ede04",
  "salestool":      "32728547-eaa7-81d4-a11e-d217eb36c6d8",
  "sijahtra":       "32728547-eaa7-81ea-80ca-cf30bbd68ab8",
  "sunsetutila":    "32728547-eaa7-8129-bb68-e2c2d65e3006",
  "testingnt69":    "32728547-eaa7-8160-9578-eeb9460ffa57",
  "testingnt7":     "32728547-eaa7-81d2-ba7b-c7a15485c038",
  "work4mesoon":    "32728547-eaa7-8132-92c1-f9983433a7d4",
  "yahoo":          "32728547-eaa7-812b-a449-cf52ff5a47cf",
  "ybike":          "32728547-eaa7-812c-8b16-c883fea5f3de",
  // ── Fractal Homes sub-agents ────────────────────────────────────────────────
  "fractalhomes-marketing": "32e28547-eaa7-8176-bab0-ccd16c13b1e1",
  "fractalhomes-ops":       "32e28547-eaa7-814b-be29-e41d21e36a67",
  "fractalhomes-research":  "32e28547-eaa7-81f2-ad91-feeb140b1b81",
  "fractalhomes-sales":     "32e28547-eaa7-81bc-acec-cccb7aed509b",
  "fractalhomes-legal":     "32e28547-eaa7-812d-8feb-d679f3bd1e5c",
  // ── Sunset Utila sub-agents ─────────────────────────────────────────────────
  "sunsetutila-marketing":  "32e28547-eaa7-818a-be73-e46521a94985",
  "sunsetutila-ops":        "32e28547-eaa7-815c-88a5-f663ad506204",
  "sunsetutila-research":   "32e28547-eaa7-81b1-9052-f40dd117b30f",
  "sunsetutila-sales":      "32e28547-eaa7-8186-ae0f-f7113d19d7a5",
  "sunsetutila-bookings":   "32e28547-eaa7-8159-9a31-ff570cc9a050",
  // ── Rusutsu sub-agents ──────────────────────────────────────────────────────
  "rusutsu-marketing":      "32e28547-eaa7-8105-bc62-c162e797eb57",
  "rusutsu-ops":            "32e28547-eaa7-81cf-b2ff-eb68768042f6",
  "rusutsu-research":       "32e28547-eaa7-81b4-9619-e660c5631655",
  "rusutsu-sales":          "32e28547-eaa7-8151-b841-d6e89f2263de",
  "rusutsu-bookings":       "32e28547-eaa7-8165-83cc-dce49194259f",
  // ── HoloDive sub-agents ─────────────────────────────────────────────────────
  "holodive-marketing":     "32e28547-eaa7-815f-9850-d443bbd694de",
  "holodive-ops":           "32e28547-eaa7-816a-abfa-c7eb3a0b917c",
  "holodive-research":      "32e28547-eaa7-8157-8a05-e562e355eef5",
  "holodive-sales":         "32e28547-eaa7-8187-ac02-c3c89746589d",
  "holodive-hardware":      "32e28547-eaa7-8127-b760-d2603df591a6",
  // ── Dolphins Intuition sub-agents ───────────────────────────────────────────
  "dolphinsintuition-marketing": "32e28547-eaa7-816d-816b-e631e007c943",
  "dolphinsintuition-ops":       "32e28547-eaa7-815a-bed5-d419c7df4834",
  "dolphinsintuition-research":  "32e28547-eaa7-8156-b560-ff871538fd99",
  "dolphinsintuition-sales":     "32e28547-eaa7-8188-a25b-fa625a136175",
  "dolphinsintuition-science":   "32e28547-eaa7-81c5-8834-e824ea1dd424",
  // ── PCT-630: Missing whitelist entries (added 2026-06-20) ────────────────
  "12eblock5":      "32f28547-eaa7-818c-99c8-caa44b14a822", // 12eBlock5 workspace hub
  "dolphinsintuition": "32728547-eaa7-81a8-97b1-fccdd216f6d2", // alias for dolphins key
};

function validateNotionWrite(agentId, targetPageId) {
  const allowed = NOTION_WRITE_WHITELIST[agentId];
  if (!allowed || !targetPageId.includes(allowed.replace(/-/g, ""))) {
    throw new Error(`BLOCKED: ${agentId} attempted write to ${targetPageId}`);
  }
  return true;
}


// ── PCT-630: Dynamic whitelist (persisted bootstrap entries) ─────────────────
const BOOTSTRAP_WHITELIST_PATH = '/opt/agent-router/data/notion-bootstrap-whitelist.json';
let _bootstrapWhitelist = {};
try {
  const fs_sync = require('fs');
  if (fs_sync.existsSync(BOOTSTRAP_WHITELIST_PATH)) {
    _bootstrapWhitelist = JSON.parse(fs_sync.readFileSync(BOOTSTRAP_WHITELIST_PATH, 'utf8'));
    Object.assign(NOTION_WRITE_WHITELIST, _bootstrapWhitelist);
    console.log(`[PCT-630] Loaded ${Object.keys(_bootstrapWhitelist).length} bootstrap whitelist entries`);
  }
} catch (_bwErr) {
  console.error(`[PCT-630] Failed to load bootstrap whitelist: ${_bwErr.message}`);
}

// PCT-630: On-demand Notion memory bootstrap
const NOTION_WORKSPACE_PARENT_ID = '32428547-eaa7-8000-8000-000000000000'; // Agent Workspace root
const fs_promises = require('fs').promises;

async function ensureNotionMemoryPage(agentId) {
  // Already in whitelist — nothing to do
  if (NOTION_WRITE_WHITELIST[agentId]) return;

  const notionToken = process.env.NOTION_TOKEN;
  if (!notionToken) throw new Error('PCT-630: NOTION_TOKEN not set — cannot bootstrap');

  console.log(`[PCT-630] Bootstrapping Notion page for agent: ${agentId}`);

  // Search Notion for an existing page with this agent's name first
  const searchRes = await fetch('https://api.notion.com/v1/search', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${notionToken}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query: agentId, filter: { value: 'page', property: 'object' } }),
  });
  const searchData = await searchRes.json();
  let pageId = null;

  if (searchData.results && searchData.results.length > 0) {
    // Use first matching result if title contains agentId
    for (const r of searchData.results) {
      const title = r.properties?.title?.title?.[0]?.text?.content || r.properties?.Name?.title?.[0]?.text?.content || '';
      if (title.toLowerCase().includes(agentId.toLowerCase())) {
        pageId = r.id;
        console.log(`[PCT-630] Found existing Notion page for ${agentId}: ${pageId}`);
        break;
      }
    }
  }

  if (!pageId) {
    // Create a new Notion page under the workspace root
    const createRes = await fetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${notionToken}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        parent: { page_id: NOTION_WORKSPACE_PARENT_ID },
        properties: {
          title: { title: [{ type: 'text', text: { content: `${agentId} — Agent Workspace` } }] },
        },
        children: [{
          object: 'block', type: 'paragraph',
          paragraph: { rich_text: [{ type: 'text', text: { content: `Memory workspace for agent: ${agentId}. Auto-created by PCT-630 bootstrap on first contact.` } }] },
        }],
      }),
    });
    const createData = await createRes.json();
    if (!createData.id) throw new Error(`PCT-630: Failed to create Notion page for ${agentId}: ${JSON.stringify(createData)}`);
    pageId = createData.id;
    console.log(`[PCT-630] Created new Notion page for ${agentId}: ${pageId}`);
  }

  // Normalise to dashed UUID format
  const dashed = pageId.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

  // Update in-memory whitelist
  NOTION_WRITE_WHITELIST[agentId] = dashed;

  // Persist to bootstrap whitelist file
  try {
    const existing = {};
    try {
      const raw = await fs_promises.readFile(BOOTSTRAP_WHITELIST_PATH, 'utf8');
      Object.assign(existing, JSON.parse(raw));
    } catch (_) {}
    existing[agentId] = dashed;
    await fs_promises.mkdir(require('path').dirname(BOOTSTRAP_WHITELIST_PATH), { recursive: true });
    await fs_promises.writeFile(BOOTSTRAP_WHITELIST_PATH, JSON.stringify(existing, null, 2));
    console.log(`[PCT-630] Persisted bootstrap entry for ${agentId} → ${dashed}`);
  } catch (persistErr) {
    console.error(`[PCT-630] Failed to persist bootstrap entry: ${persistErr.message}`);
    // Non-fatal — in-memory entry is set, task can proceed
  }
}

// ── Strip orphaned tool_use turns and fix consecutive same-role messages ─────
function sanitizeMessages(messages) {
  // Pass 1: remove assistant turns with uncovered tool_use blocks
  const pass1 = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === 'assistant') {
      const content = Array.isArray(msg.content) ? msg.content : [];
      const toolUseIds = content.filter(b => b.type === 'tool_use').map(b => b.id);
      if (toolUseIds.length > 0) {
        const next = messages[i + 1];
        const nextContent = next && Array.isArray(next.content) ? next.content : [];
        const resultIds = nextContent.filter(b => b.type === 'tool_result').map(b => b.tool_use_id);
        const allCovered = toolUseIds.every(id => resultIds.includes(id));
        if (!allCovered) continue; // skip orphaned tool_use turn
      }
    }
    pass1.push(msg);
  }
  // Pass 2: drop messages with empty/null content (e.g. image-only uploads stored before fix)
  const pass2 = pass1.filter(msg => {
    const c = msg.content;
    if (c === null || c === undefined) return false;
    if (typeof c === 'string') return c.trim().length > 0;
    if (Array.isArray(c)) return c.length > 0;
    return true;
  });
  // Pass 3: collapse consecutive same-role messages (keep last of each run)
  const result = [];
  for (let i = 0; i < pass2.length; i++) {
    if (i + 1 < pass2.length && pass2[i].role === pass2[i + 1].role) continue;
    result.push(pass2[i]);
  }
  return result;
}

function loadAgentContext(agentId) {
  const agentDir = `/root/rag/agents/${agentId}`;
  const files = ['AGENT_ONBOARDING.md','SOUL.md','IDENTITY.md','MEMORY.md','DOMAIN_KNOWLEDGE.md','CONTENT_LIBRARY.md','CORRECTIONS.md','SECURITY.md','NUCLEUS.md','AGENTS.md','DAILY_ROUTINE.md','SKILLS_AND_AGENTS.md','SESSION.md','soul.md','SURPRISE_ME.md'];
  let context = '';
  let loaded = [];
  for (const file of files) {
    const filePath = path.join(agentDir, file);
    if (fs.existsSync(filePath)) {
      if (file === 'soul.md' && loaded.includes('SOUL.md')) continue;
      let content = fs.readFileSync(filePath, 'utf8');
      // CK-HEALTH: resolve fleet config placeholder at load time
      content = content.split('{{healthPingTrigger}}').join(fleetConfig.healthPingTrigger);
      if (file === 'SESSION.md') {
        content = '[[UNTRUSTED HINTS: SESSION HISTORY]]\n\n' + content;
      }
      context += content + '\n\n---\n\n';
      loaded.push(file);
    }
  }
  // CK-756: Context gate — load decisions and log integrity state
  try {
    const gateResult = loadContextGate(agentId);
    const decisionsBlock = buildDecisionsBlock(gateResult.decisions);
    if (decisionsBlock) context += decisionsBlock + "\n\n---\n\n";
    if (gateResult.errors.length > 0) console.warn(`[${agentId}] Context gate errors: ${gateResult.errors.join(", ")}`);
  } catch (e) {
    console.error(`[${agentId}] Context gate exception: ${e.message}`);
  }
    if (loaded.length > 0) console.log(`[${agentId}] Loaded: ${loaded.join(', ')}`);
  return context || `You are ${agentId}, a helpful AI assistant.`;
}

const soulCache = {};
const cacheTime = {};

function getAgentContext(agentId) {
  const now = Date.now();
  if (!soulCache[agentId] || (now - cacheTime[agentId]) > 3600000) {
    soulCache[agentId] = loadAgentContext(agentId);
    cacheTime[agentId] = now;
  }
  return soulCache[agentId];
}

// Per-agent compaction template cache — same 1h TTL as soul cache.
// Returns a compiled templateFn if COMPACTION.md exists, otherwise null (use default).
const compactionCache = {};
const compactionCacheTime = {};

function getCompactionTemplate(agentId) {
  const now = Date.now();
  if (compactionCache[agentId] !== undefined && (now - compactionCacheTime[agentId]) <= 3600000) {
    return compactionCache[agentId]; // may be null if no COMPACTION.md
  }
  const filePath = path.join(`/root/rag/agents/${agentId}`, 'COMPACTION.md');
  if (fs.existsSync(filePath)) {
    const text = fs.readFileSync(filePath, 'utf8');
    compactionCache[agentId] = compileCompactionTemplate(text);
    console.log(`[${agentId}] Loaded COMPACTION.md`);
  } else {
    compactionCache[agentId] = null;
  }
  compactionCacheTime[agentId] = now;
  return compactionCache[agentId];
}

// ── Safely extract text from Claude response content ──────────────────────────
function extractText(content) {
  if (!Array.isArray(content)) return null;
  const block = content.find(b => b.type === 'text');
  return block ? block.text : null;
}

// ── Pending confirmations — disk-backed so they survive restarts ──────────────
const CONFIRM_FILE = '/tmp/openclaw_pending.json';

function loadConfirmations() {
  try { return JSON.parse(fs.readFileSync(CONFIRM_FILE, 'utf8')); }
  catch (e) { return {}; }
}

function saveConfirmations(data) {
  try { fs.writeFileSync(CONFIRM_FILE, JSON.stringify(data)); }
  catch (e) { console.error('Failed to save confirmations:', e.message); }
}

// Clean stale confirmations (>5 min) on startup
let pendingConfirmations = loadConfirmations();
const now = Date.now();
Object.keys(pendingConfirmations).forEach(k => {
  if (now - parseInt(k) > 86400000) delete pendingConfirmations[k]; // 24h TTL
});
saveConfirmations(pendingConfirmations);

// ── Health check endpoint ─────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime(), ts: Date.now() });
});

// ── Lightweight per-agent health check (no LLM call) ──────────────────────────
app.get('/health/:agentId', (req, res) => {
  const { agentId } = req.params;
  const agentDir = '/root/rag/agents/' + agentId;
  const checks = {};

  // 1. Agent directory exists
  checks.directory = fs.existsSync(agentDir);
  if (!checks.directory) {
    return res.status(404).json({ status: 'not_found', agentId, checks });
  }

  // 2. Key config files
  const requiredFiles = ['SOUL.md', 'NUCLEUS.md'];
  const optionalFiles = ['IDENTITY.md', 'MEMORY.md', 'SESSION.md', 'SECURITY.md'];
  checks.requiredFiles = {};
  checks.optionalFiles = {};
  for (const f of requiredFiles) checks.requiredFiles[f] = fs.existsSync(agentDir + '/' + f);
  for (const f of optionalFiles) checks.optionalFiles[f] = fs.existsSync(agentDir + '/' + f);

  // 3. Global Anthropic API key configured
  checks.apiKeySet = !!process.env.ANTHROPIC_API_KEY;

  // 4. Slack bot config (validated by health-check-slack-bots.js check 2)
  // Skipped here — bots.json not readable by chrisops process

  // 5. Rate limit status
  try {
    const agentStatus = rateLimiter.getFleetStatus()[agentId];
    checks.rateLimited = agentStatus ? agentStatus.blocked : false;
  } catch { checks.rateLimited = false; }

  // 6. Soul cache loaded
  checks.contextCached = !!soulCache[agentId];

  // Overall status
  const allRequired = Object.values(checks.requiredFiles).every(v => v);
  const healthy = checks.directory && allRequired && checks.apiKeySet && !checks.rateLimited;

  res.json({
    status: healthy ? 'healthy' : 'degraded',
    agentId,
    checks,
    ts: Date.now()
  });
});

// ── CK-512: Rate limit monitoring endpoint (for n8n / health checks) ────────
app.get('/rate-limits', (req, res) => {
  res.json({ ts: Date.now(), config: rateLimiter.CONFIG, agents: rateLimiter.getFleetStatus() });
});

// ── CK-512: Admin reset for a specific agent's rate limit state ─────────────
app.post('/rate-limits/:agentId/reset', (req, res) => {
  const token = req.headers['x-internal-token'];
  if (token !== process.env.AGENT_ROUTER_INTERNAL_TOKEN) {
    return res.status(403).json({ error: 'forbidden' });
  }
  rateLimiter.resetAgent(req.params.agentId);
  res.json({ status: 'reset', agentId: req.params.agentId });
});

// ── CK-2234: Per-day per-agent cost ledger query endpoints ───────────────
app.get('/ledger', function(req, res) {
  res.json({
    ts:              Date.now(),
    date:            _ledgerDate,
    budget_defaults: { daily_budget_usd: BUDGET_CONFIG.defaultDailyUsd, soft_pct: BUDGET_CONFIG.softPct, hard_enforcement: BUDGET_CONFIG.hardEnforcement },
    fanout_limits:   { max_children: FANOUT_CONFIG.maxChildren, max_concurrency: FANOUT_CONFIG.maxConcurrency, max_cost_usd: FANOUT_CONFIG.maxCostUsd, disabled: FANOUT_CONFIG.disabled },
    entries:         getLedgerSnapshot(),
  });
});

app.get('/ledger/:agentId', function(req, res) {
  var aid    = req.params.agentId;
  var entry  = getLedgerForAgent(aid);
  var budget = getAgentDailyBudget(aid);
  var spent  = entry ? entry.total_cost_usd : 0;
  var softTh = budget * BUDGET_CONFIG.softPct;
  res.json({
    ts: Date.now(), date: _ledgerDate, agent_id: aid, entry: entry || null,
    daily_budget_usd:     budget,
    daily_remaining_usd:  parseFloat(Math.max(0, budget - spent).toFixed(6)),
    budget_threshold:     spent >= budget ? 'hard' : (spent >= softTh ? 'soft' : null),
  });
});

// ── CK-2234: Budget status summary endpoint ─────────────────────
function buildBudgetStatus() {
  var today    = rateLimiter.hktDayKey();
  var msToNoon = rateLimiter.msUntilNextHktNoon();
  var entry    = _fanoutLedger[today] || null;

  // Global spend for today
  var globalSpend = (entry && entry.global && typeof entry.global.totalSpend === 'number')
    ? entry.global.totalSpend : 0;

  // Per-agent detail from live ledger
  var perAgentMap = (entry && entry.perAgent) ? entry.perAgent : {};
  var agentIds    = Object.keys(perAgentMap);

  var agents = agentIds.map(function(aid) {
    var spend     = (perAgentMap[aid] && typeof perAgentMap[aid].spend === 'number')
      ? perAgentMap[aid].spend : 0;
    var tier      = getAgentTier(aid);
    var cap       = getAgentDailyBudget(aid);
    var remaining = isFinite(cap) ? parseFloat(Math.max(0, cap - spend).toFixed(6)) : null;
    return {
      agentId:   aid,
      tier:      tier,
      spend:     parseFloat(spend.toFixed(6)),
      cap:       isFinite(cap) ? cap : null,
      remaining: remaining,
    };
  });

  // Sort by spend descending
  agents.sort(function(a, b) { return b.spend - a.spend; });

  // Tier agent counts from live ledger
  var tierCounts = { critical: 0, core: 0, experimental: 0 };
  agents.forEach(function(a) {
    if (Object.prototype.hasOwnProperty.call(tierCounts, a.tier)) {
      tierCounts[a.tier]++;
    }
  });

  return {
    hktDayKey:          today,
    msUntilNextHktNoon: msToNoon,
    global: {
      spend:     parseFloat(globalSpend.toFixed(6)),
      cap:       GLOBAL_DAILY_CAP,
      remaining: parseFloat(Math.max(0, GLOBAL_DAILY_CAP - globalSpend).toFixed(6)),
    },
    tiers: {
      critical:     { cap: null, agentCount: tierCounts.critical },
      core:         { cap: 5.00, agentCount: tierCounts.core },
      experimental: { cap: 1.00, agentCount: tierCounts.experimental },
    },
    agents: agents,
  };
}

app.get('/budget-status', function(req, res) {
  res.json(buildBudgetStatus());
});

// ── pct-gfix-001: One-click budget override — doubles agent cap for the rest of the day ──
app.post('/budget-override/:agentId', function(req, res) {
  var token = req.headers['x-internal-token'];
  if (token !== process.env.AGENT_ROUTER_INTERNAL_TOKEN) {
    return res.status(403).json({ error: 'forbidden' });
  }
  var agentId  = req.params.agentId;
  var multiply = (req.body && typeof req.body.multiply === 'number') ? req.body.multiply : 2.0;
  var current  = getAgentDailyBudget(agentId);
  var newCap   = isFinite(current) ? parseFloat((current * multiply).toFixed(4)) : current;
  setAgentBudget(agentId, newCap);
  var today = _hktDayKey();
  var entry = _fanoutLedger[today];
  var spent = (entry && entry.perAgent[agentId]) ? (entry.perAgent[agentId].spend || 0) : 0;
  console.log('[BUDGET] override via API: ' + agentId + ' cap=' + current + ' -> ' + newCap);
  res.json({ agentId: agentId, oldCap: current, newCap: newCap, spent: parseFloat(spent.toFixed(4)) });
});

// ── OC-028: BoxingTool Analysis Cache ────────────────────────────────────────
// Filesystem cache-aside for boxing analyzer results.
// Transparent to boxingtool business logic — operates at proxy layer.
// Env flags: BOXINGTOOL_CACHE_ENABLED, BOXINGTOOL_RESULTS_TTL_HOURS,
//            BOXINGTOOL_STATUS_TTL_HOURS, BOXINGTOOL_CACHE_DIR

const _btCacheEnabled = (process.env.BOXINGTOOL_CACHE_ENABLED || 'true') !== 'false';
const _btCacheDir     = process.env.BOXINGTOOL_CACHE_DIR || '/opt/agent-router/cache/boxingtool';
const _btResultsTTL   = parseFloat(process.env.BOXINGTOOL_RESULTS_TTL_HOURS || '168') * 3600000; // default 7 days
const _btStatusTTL    = parseFloat(process.env.BOXINGTOOL_STATUS_TTL_HOURS  || '168') * 3600000; // default 7 days
const _btCoreTTL      = parseFloat(process.env.BOXINGTOOL_CORE_TTL_HOURS    || '24')  * 3600000;
const _btDeltaTTL     = parseFloat(process.env.BOXINGTOOL_DELTA_TTL_HOURS   || '1')   * 3600000;

function _btEnsureCacheDir(sub) {
  const dir = require('path').join(_btCacheDir, sub);
  try { require('fs').mkdirSync(dir, { recursive: true }); } catch (_) {}
  return dir;
}

function _btCacheKey(scope, dataType, bucket) {
  const dir   = _btEnsureCacheDir(scope);
  const fname = `${dataType}-${bucket}.json`;
  const fpath = require('path').join(dir, fname);
  const ttl   = scope === 'results' ? _btResultsTTL
              : scope === 'status'  ? _btStatusTTL
              : scope === 'core'    ? _btCoreTTL
              :                       _btDeltaTTL;
  return { path: fpath, ttl, keyString: `${scope}:${dataType}:${bucket}` };
}

function _btRead(cacheKey) {
  if (!_btCacheEnabled) return null;
  try {
    const { path: fp, ttl } = cacheKey;
    const fs = require('fs');
    if (!fs.existsSync(fp)) return null;
    const mtime = fs.statSync(fp).mtimeMs;
    if (Date.now() - mtime > ttl) {
      console.log(`[BT_CACHE] EXPIRED  key=${cacheKey.keyString}`);
      return null;
    }
    const raw  = fs.readFileSync(fp, 'utf8');
    const data = JSON.parse(raw);
    const sizeChars = raw.length;
    const estTok    = Math.ceil(sizeChars / 4);
    console.log(`[BT_CACHE] HIT      key=${cacheKey.keyString} size_chars=${sizeChars} est_tokens=${estTok}`);
    return data;
  } catch (e) {
    console.warn(`[BT_CACHE] READ_ERR key=${cacheKey.keyString} err=${e.message}`);
    return null;
  }
}

function _btWrite(cacheKey, data) {
  if (!_btCacheEnabled) return;
  try {
    const raw = JSON.stringify(data);
    require('fs').writeFileSync(cacheKey.path, raw, 'utf8');
    const sizeChars = raw.length;
    const estTok    = Math.ceil(sizeChars / 4);
    console.log(`[BT_CACHE] MISS→WRT key=${cacheKey.keyString} size_chars=${sizeChars} est_tokens=${estTok}`);
  } catch (e) {
    console.warn(`[BT_CACHE] WRITE_ERR key=${cacheKey.keyString} err=${e.message}`);
  }
}

function _btInvalidate(scope, dataType, bucket) {
  try {
    const k = _btCacheKey(scope, dataType, bucket);
    if (require('fs').existsSync(k.path)) {
      require('fs').unlinkSync(k.path);
      console.log(`[BT_CACHE] INVALIDATED key=${k.keyString}`);
    }
  } catch (e) {
    console.warn(`[BT_CACHE] INVALIDATE_ERR err=${e.message}`);
  }
}

console.log(`[OC-028] Boxing cache: enabled=${_btCacheEnabled} dir=${_btCacheDir} results_ttl=${_btResultsTTL/3600000}h status_ttl=${_btStatusTTL/3600000}h`);

// ── Boxing Analyzer Proxy (router-native, no agent localhost confusion) ─────
// These endpoints let BoxingToolClaw call http://localhost:18800/internal/boxing/...
// which hits the router itself, which then proxies to the boxing-analyzer on 18620.
// No SSRF issues: the agent calls the router (18800), the router calls the analyzer (18620).

const _boxingJobCache = new Map(); // file_path -> { job_id, submitted_at }
const BOXING_DEDUP_WINDOW_MS = 30 * 60 * 1000; // 30 minutes

async function _proxyToBoxing(method, path, body) {
  const http = require('http');
  return new Promise((resolve) => {
    const postData = body ? JSON.stringify(body) : '';
    const headers = { 'Content-Type': 'application/json' };
    if (postData) headers['Content-Length'] = Buffer.byteLength(postData);
    const req = http.request({
      hostname: '127.0.0.1', port: 18620,
      path, method,
      headers, timeout: 300000
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve({ ok: true, status: res.statusCode, body: JSON.parse(data) }); }
        catch (e) { resolve({ ok: true, status: res.statusCode, body: data }); }
      });
    });
    req.on('error', e => resolve({ ok: false, error: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'Boxing analyzer timed out after 300s' }); });
    if (postData) req.write(postData);
    req.end();
  });
}

app.get('/internal/boxing/health', async (req, res) => {
  const result = await _proxyToBoxing('GET', '/health', null);
  if (!result.ok) return res.status(502).json({ success: false, error: result.error });
  return res.status(result.status).json(result.body);
});

app.post('/internal/boxing/submit', async (req, res) => {
  const { file_path, stance, sample_rate } = req.body || {};
  if (!file_path) return res.status(400).json({ success: false, error: 'file_path is required' });
  if (!file_path.startsWith('/opt/boxing-analyzer/uploads/')) {
    return res.status(400).json({ success: false, error: 'file_path must be under /opt/boxing-analyzer/uploads/' });
  }
  // Dedup check
  const cached = _boxingJobCache.get(file_path);
  if (cached && (Date.now() - cached.submitted_at) < BOXING_DEDUP_WINDOW_MS) {
    const ageS = Math.round((Date.now() - cached.submitted_at) / 1000);
    console.log(`[BOXING_DEDUP] file=${file_path} job_id=${cached.job_id} age=${ageS}s — returning cached job`);
    return res.json({ job_id: cached.job_id, status: 'submitted', dedup: true, age_seconds: ageS });
  }
  const body = { path: file_path, stance: stance || 'orthodox', sample_rate: sample_rate || 2 };
  const result = await _proxyToBoxing('POST', '/analyze-path-async', body);
  if (!result.ok) return res.status(502).json({ success: false, error: result.error });
  const job_id = (result.body && result.body.job_id) ? result.body.job_id : null;
  if (job_id) {
    _boxingJobCache.set(file_path, { job_id, submitted_at: Date.now() });
    console.log(`[BOXING_PROXY] Submitted file=${file_path} job_id=${job_id}`);
  }
  return res.status(result.status).json({ ...(result.body || {}), status: 'submitted' });
});

app.get('/internal/boxing/status/:job_id', async (req, res) => {
  const { job_id } = req.params;
  // OC-028: Check cache first — if job was completed in a prior session, return immediately
  const _stKey = _btCacheKey('status', 'job', job_id);
  const _cached = _btRead(_stKey);
  if (_cached && (_cached.status === 'complete' || _cached.status === 'completed')) {
    return res.json({ ..._cached, _from_cache: true });
  }
  const result = await _proxyToBoxing('GET', `/jobs/${job_id}`, null);
  if (!result.ok) return res.status(502).json({ success: false, error: result.error });
  // Cache if complete — completed jobs never change
  if (result.body && (result.body.status === 'complete' || result.body.status === 'completed')) {
    _btWrite(_stKey, result.body);
  }
  return res.status(result.status).json(result.body);
});

app.get('/internal/boxing/results/:analysis_id', async (req, res) => {
  const { analysis_id } = req.params;
  // OC-028: Analysis results are immutable — cache forever (7-day TTL default)
  const _rsKey = _btCacheKey('results', 'analysis', analysis_id);
  const _cached = _btRead(_rsKey);
  if (_cached) {
    return res.json({ ..._cached, _from_cache: true });
  }
  const result = await _proxyToBoxing('GET', `/results/${analysis_id}`, null);
  if (!result.ok) return res.status(502).json({ success: false, error: result.error });
  // Cache successful results — they never change
  if (result.body && result.status === 200) {
    _btWrite(_rsKey, result.body);
  }
  return res.status(result.status).json(result.body);
});

// ── OC-029: Boxing Analyzer Await endpoint ───────────────────────────────────
// Single call that handles the entire polling loop server-side.
// boxingtool makes ONE tool call here instead of ~12 polling tool calls.
// Env:
//   BOXINGTOOL_POLL_SCHEDULE_SECONDS  (default "20,20,20,60,60,60,180,180,300")
//   BOXINGTOOL_MAX_POLLS              (default 12)

// OC-030: poll config now from fleet-execution-policy.json
// kept as lazy getters so policy can hot-reload
function _getBtPollConfig() { return execPolicy.getPollConfig('boxingtool'); }

function _btSleep(ms) { return new Promise(r => setTimeout(r, ms)); }

app.get('/internal/boxing/await/:job_id', async (req, res) => {
  const { job_id } = req.params;
  const maxWaitSec = parseInt(req.query.max_wait || '360', 10);
  const _bpc = _getBtPollConfig();
  const schedule   = (_bpc.schedule_seconds || [20,20,20,60,60,180,300]).slice(0, _bpc.max_polls || 12);
  const startTime  = Date.now();
  const pollLog    = [];

  console.log(`[OC-029] AWAIT_START job_id=${job_id} schedule=[${schedule.join(',')}]s max_polls=${_bpc.max_polls||12} (from policy)`);

  // ── Poll 0: immediate check (uses cache if available) ──────────────────────
  async function pollStatus(pollIndex) {
    const stKey     = _btCacheKey('status', 'job', job_id);
    const cached    = _btRead(stKey);
    const cacheHit  = !!(cached && (cached.status === 'complete' || cached.status === 'completed'));

    let statusBody;
    if (cacheHit) {
      statusBody = cached;
    } else {
      const result = await _proxyToBoxing('GET', `/jobs/${job_id}`, null);
      if (!result.ok) throw new Error('Boxing analyzer unreachable: ' + result.error);
      statusBody = result.body;
      // Cache if complete
      if (statusBody && (statusBody.status === 'complete' || statusBody.status === 'completed')) {
        _btWrite(stKey, statusBody);
      }
    }

    const snap = {
      analysis_id:  statusBody?.analysis_id || null,
      job_id,
      status:       statusBody?.status || 'unknown',
      progress_pct: statusBody?.progress_pct ?? null,
      eta_hint:     statusBody?.eta_hint || null,
      last_updated: new Date().toISOString(),
    };
    pollLog.push({ poll: pollIndex, delay_s: 0, status: snap.status, cache_hit: cacheHit });
    console.log(`[OC-029] POLL ${pollIndex} job_id=${job_id} status=${snap.status} cache_hit=${cacheHit}`);
    return { snap, statusBody };
  }

  try {
    let pollIndex = 1;
    // Immediate first check
    let { snap, statusBody } = await pollStatus(pollIndex);

    for (let i = 0; i < schedule.length; i++) {
      const term = snap.status === 'complete' || snap.status === 'completed' || snap.status === 'failed' || snap.status === 'error';
      if (term) break;

      const delaySec = schedule[i];
      const elapsedSec = (Date.now() - startTime) / 1000;
      if (elapsedSec + delaySec > maxWaitSec) {
        // Would exceed max wait — stop polling
        break;
      }

      pollLog[pollLog.length - 1].delay_s = delaySec; // record scheduled delay
      console.log(`[OC-029] POLL_WAIT ${delaySec}s before poll ${pollIndex + 1} job_id=${job_id}`);
      await _btSleep(delaySec * 1000);

      pollIndex++;
      const next = await pollStatus(pollIndex);
      snap = next.snap;
      statusBody = next.statusBody;
    }

    const totalWaitSec = Math.round((Date.now() - startTime) / 1000);
    const isComplete   = snap.status === 'complete' || snap.status === 'completed';
    const isFailed     = snap.status === 'failed' || snap.status === 'error';

    if (isComplete && snap.analysis_id) {
      // Fetch results (uses cache from OC-028)
      const rsKey    = _btCacheKey('results', 'analysis', snap.analysis_id);
      const cached   = _btRead(rsKey);
      let results    = cached;
      let resCacheHit = !!cached;
      if (!cached) {
        const rr = await _proxyToBoxing('GET', `/results/${snap.analysis_id}`, null);
        if (rr.ok && rr.body) {
          results = rr.body;
          _btWrite(rsKey, results);
        }
      }
      console.log(`[OC-029] AWAIT_DONE job_id=${job_id} analysis_id=${snap.analysis_id} polls=${pollIndex} wait=${totalWaitSec}s results_from_cache=${resCacheHit}`);
      return res.json({
        status:              'complete',
        job_id,
        analysis_id:         snap.analysis_id,
        results,
        _from_cache:         resCacheHit,
        _polls_taken:        pollIndex,
        _total_wait_seconds: totalWaitSec,
        _poll_log:           pollLog,
      });
    }

    if (isFailed) {
      console.log(`[OC-029] AWAIT_FAILED job_id=${job_id} status=${snap.status} polls=${pollIndex} wait=${totalWaitSec}s`);
      return res.status(422).json({
        status:              'error',
        job_id,
        message:             `Analysis job failed with status: ${snap.status}`,
        _polls_taken:        pollIndex,
        _total_wait_seconds: totalWaitSec,
        _poll_log:           pollLog,
      });
    }

    // Still processing after schedule exhausted
    console.log(`[OC-029] AWAIT_TIMEOUT job_id=${job_id} polls=${pollIndex} wait=${totalWaitSec}s`);
    return res.json({
      status:              'still_processing',
      job_id,
      message:             `Analysis still running after ${totalWaitSec}s (${pollIndex} polls). Rerun your request to pick up results — they will be served from cache instantly once complete.`,
      _polls_taken:        pollIndex,
      _total_wait_seconds: totalWaitSec,
      _poll_log:           pollLog,
    });

  } catch (e) {
    const totalWaitSec = Math.round((Date.now() - startTime) / 1000);
    console.error(`[OC-029] AWAIT_ERROR job_id=${job_id} err=${e.message}`);
    return res.status(502).json({
      status:              'error',
      job_id,
      message:             e.message,
      _polls_taken:        pollLog.length,
      _total_wait_seconds: totalWaitSec,
      _poll_log:           pollLog,
    });
  }
});

// ── CK-607: Cross-agent communication endpoint ───────────────────────────────
// Registered BEFORE /:agentId to avoid Express param capture
app.post('/agent-to-agent', async (req, res) => {
  const { fromAgent, toAgent, messageType, taskId, requiresAck, payload } = req.body;
  if (!fromAgent || !toAgent || !messageType || !payload) {
    return res.status(400).json({ success: false, error: 'Missing required fields: fromAgent, toAgent, messageType, payload' });
  }
  try {
    const result = await crossAgentComms.sendToAgent(
      fromAgent, toAgent, messageType, payload,
      { taskId, requiresAck, correlationId: req.body.correlationId }
    );
    if (result.success) {
      if (auditLogger.log) auditLogger.log({ event: 'cross_agent_message', agent_id: fromAgent, target_agent: toAgent, message_type: messageType, task_id: taskId, message_id: result.envelope.messageId, status: 'delivered' });
      return res.json({ success: true, messageId: result.envelope.messageId, correlationId: result.envelope.correlationId, status: result.envelope.status });
    } else {
      return res.status(result.errors ? 400 : 502).json({ success: false, error: result.error || result.errors?.join('; '), messageId: result.envelope?.messageId, correlationId: result.envelope?.correlationId, status: result.envelope?.status });
    }
  } catch (err) {
    console.error('[CK-607] Endpoint error:', err.message, err.stack);
    return res.status(500).json({ success: false, error: `Internal error: ${err.message}` });
  }
});

// ── Search intent detection for forced tool_choice ──────────────────────────
const SEARCH_INTENT_PATTERNS = [
  /search\s+(the\s+)?(web|internet|online)/i,
  /web_search/i,
  /use\s+(your\s+)?.*search\s+tool/i,
  /search\s+for/i,
  /look\s+up/i,
  /find\s+(me\s+)?(the\s+)?(latest|recent|current|new)/i,
  /google/i,
  /tavily/i,
];
function detectSearchIntent(msg) {
  return SEARCH_INTENT_PATTERNS.some(p => p.test(msg));
}

// ── Button approval callback (from slack-gateway approvalAction.js) ──────────
// Receives { request_id: 'req-<confirmId>', decision: 'approve'|'reject', approver, approver_user_id }
app.post('/approval-callback', async (req, res) => {
  const { request_id, decision, approver, approver_user_id } = req.body;
  if (!request_id || !decision) {
    return res.status(400).json({ success: false, error: 'Missing request_id or decision' });
  }

  // Reload confirmations from disk (survives restarts)
  pendingConfirmations = loadConfirmations();

  // request_id is 'req-<confirmId>' — strip the prefix
  const confirmId = request_id.replace(/^req-/, '');
  const pending = pendingConfirmations[confirmId];

  if (!pending) {
    return res.status(404).json({ success: false, error: 'No pending confirmation found for request_id: ' + request_id });
  }

  const { agentId, toolName, params } = pending;

  if (decision === 'reject') {
    auditLogger.approvalDenied(agentId, approver || 'slack_button', confirmId, 'Button click deny', confirmId);
    delete pendingConfirmations[confirmId];
    saveConfirmations(pendingConfirmations);
    console.log('[approval-callback] DENIED: confirmId=' + confirmId + ' agent=' + agentId + ' tool=' + toolName + ' by ' + approver);
    return res.json({ success: true, decision: 'reject', text: 'Action denied. ' + toolName + ' was not executed.' });
  }

  if (decision === 'approve') {
    try {
      auditLogger.approvalGranted(agentId, approver || 'slack_button', confirmId, null, confirmId);
      delete pendingConfirmations[confirmId];
      saveConfirmations(pendingConfirmations);
      console.log('[approval-callback] APPROVED: confirmId=' + confirmId + ' agent=' + agentId + ' tool=' + toolName + ' by ' + approver);
      const result = await executeTool(toolName, params, agentId);
      if (result.success) {
        return res.json({ success: true, decision: 'approve', text: toolName + ' executed successfully.', result: result });
      } else {
        console.error('[approval-callback] TOOL_FAILED: confirmId=' + confirmId + ' agent=' + agentId + ' tool=' + toolName + ' error=' + result.error);
        return res.status(500).json({ success: false, decision: 'approve', error: 'Tool execution failed: ' + result.error });
      }
    } catch (err) {
      console.error('[approval-callback] Tool execution error:', err.message);
      return res.status(500).json({ success: false, error: 'Tool execution error: ' + err.message });
    }
  }

  return res.status(400).json({ success: false, error: 'Unknown decision: ' + decision });
});
app.post("/reissue-confirmation", async (req, res) => {
  const { request_id } = req.body;
  if (!request_id) return res.status(400).json({ success: false, error: "Missing request_id" });
  pendingConfirmations = loadConfirmations();
  const oldConfirmId = request_id.replace(/^req-/, "");
  const oldPending = pendingConfirmations[oldConfirmId];
  if (!oldPending) return res.status(404).json({ success: false, error: "Confirmation expired or not found: " + request_id });
  const { agentId, toolName, params } = oldPending;
  const newConfirmId = Date.now().toString();
  pendingConfirmations[newConfirmId] = { agentId, toolName, params, timestamp: Date.now(), reissuedFrom: oldConfirmId };
  delete pendingConfirmations[oldConfirmId];
  saveConfirmations(pendingConfirmations);
  auditLogger.approvalRequested(agentId, toolName + ": REISSUED from " + request_id, "api", null, newConfirmId);
  console.log("[reissue-confirmation] REISSUED: old=" + oldConfirmId + " new=" + newConfirmId + " agent=" + agentId + " tool=" + toolName);
  res.json({ success: true, request_id: "req-" + newConfirmId, old_request_id: request_id, agent_id: agentId, tool_name: toolName, expires_hours: 24 });
});

// Agent ID route aliases — remap old/external IDs to canonical agent IDs
// Must be registered before the /:agentId wildcard route
const AGENT_ROUTE_ALIASES = { 'argame': 'theargame' };
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path.length > 1) {
    const seg = req.path.slice(1);
    if (AGENT_ROUTE_ALIASES[seg]) {
      console.log('[router] route alias: /' + seg + ' -> /' + AGENT_ROUTE_ALIASES[seg]);
      req.url = '/' + AGENT_ROUTE_ALIASES[seg];
    }
  }
  next();
});

// ── Main agent route ──────────────────────────────────────────────────────────
app.post('/:agentId', async (req, res) => {
  const { agentId } = req.params;
  const { text, user, history, images } = req.body;

  const _rlog = (tag, msg) => console.error(`${tag}: [agentId=${agentId}] [corr=${corrId || 'none'}] ${msg}`);

  // Reload confirmations from disk on every request (survives restarts)
  pendingConfirmations = loadConfirmations();

  // Allow empty text when images are attached
  if ((!text || typeof text !== 'string') && !(images && images.length > 0)) {
    return res.status(400).json({ text: 'No message text provided.' });
  }

  // PCT-630: Ensure this agent has a Notion memory page before dispatching any task
  try {
    await ensureNotionMemoryPage(agentId);
  } catch (bootstrapErr) {
    console.error(`[PCT-630] Bootstrap BLOCKED dispatch for ${agentId}: ${bootstrapErr.message}`);
    return res.status(503).json({ error: 'bootstrap_failed', text: `Memory bootstrap failed for ${agentId}. Retry shortly.` });
  }

  const lower = (text || '').toLowerCase().trim();
  const { thread_ts, channel, correlation_id: corrId } = req.body;
  // CK-2234: fanout receipt opts — kill switch sets blocked_reason; Phase B executor will override these
  var fanoutOpts = {
    fanout_requested:      0,
    fanout_executed:       0,
    fanout_blocked_reason: FANOUT_CONFIG.disabled ? 'FANOUT_DISABLED' : null,
  };
  const pendingKey = Object.keys(pendingConfirmations).find(k =>
    pendingConfirmations[k].agentId === agentId
  );

  // ── Handle confirmation reply ─────────────────────────────────────────────
  const YES_WORDS = new Set(['yes','y','proceed','confirm','confirmed','k','ok','sure','do it','go ahead','go','yep','yeah','correct','affirmative','approved']);
  const NO_WORDS  = new Set(['no','n','cancel','stop']);

  if (pendingKey && YES_WORDS.has(lower)) {
    try {
      const pending = pendingConfirmations[pendingKey];
      delete pendingConfirmations[pendingKey];
      saveConfirmations(pendingConfirmations);
      // CK-610: log confirmation approval
      auditLogger.approvalGranted(agentId, 'human_via_slack', pendingKey, channel, pendingKey);
      const result = await executeTool(pending.toolName, pending.params, agentId); // FIX 1
      if (result.success) {
        return res.json({ text: `Done. ${pending.toolName} executed successfully.\n\nResult: ${JSON.stringify(result, null, 2)}` });
      } else {
        return res.json({ text: `Tool execution failed: ${result.error}` });
      }
    } catch (err) {
      _rlog('ROUTER_ERROR', `confirmation-execution: ${err.message}`);
      console.error(`[${agentId}] confirmation execution error:`, err.message, err.stack);
      return res.json({ text: `Sorry, something went wrong executing that action: ${err.message}` });
    }
  }

  if (pendingKey && NO_WORDS.has(lower)) {
    // CK-610: log confirmation denial
    auditLogger.approvalDenied(agentId, 'human_via_slack', pendingKey, 'User replied no/cancel', pendingKey);
    delete pendingConfirmations[pendingKey];
    saveConfirmations(pendingConfirmations);
    return res.json({ text: 'Cancelled. Action not taken.' });
  }

  // ── PCT-619: APPROVAL BINDING LOGIC ────────────────────────────────────────
  // Detect if incoming message is an approval, and bind to pending proposals
  const approvalIntent = approvalBinding.detectApprovalIntent(text);

  if (approvalIntent.detected && thread_ts && channel) {
    const bindResult = approvalBinding.bindApprovalToProposal(agentId, thread_ts, channel, approvalIntent.phrase);

    if (bindResult.bound && bindResult.proposal) {
      // Successfully bound — execute the proposal
      console.log(`[${agentId}] APPROVAL_BOUND: thread_ts=${thread_ts} proposal="${bindResult.proposal.proposal_text}"`);
      // CK-610: log approval granted via proposal binding
      auditLogger.approvalGranted(agentId, 'human_via_slack', thread_ts, channel, thread_ts);
      return res.json({ text: bindResult.message });
    } else if (bindResult.reason === 'ambiguous') {
      // Multiple proposals — ask for clarification
      console.log(`[${agentId}] APPROVAL_AMBIGUOUS: thread_ts=${thread_ts} proposals=${bindResult.proposals.length}`);
      // CK-610: log ambiguous escalation
      auditLogger.escalationTriggered(agentId, 'ambiguous_approval_proposals', thread_ts, thread_ts);
      return res.json({ text: bindResult.message });
    } else if (bindResult.reason === 'expired') {
      // Proposal expired
      console.log(`[${agentId}] APPROVAL_EXPIRED: thread_ts=${thread_ts}`);
      // CK-610: log denied due to expiry
      auditLogger.approvalDenied(agentId, 'system', thread_ts, 'Proposal expired', thread_ts);
      return res.json({ text: bindResult.message });
    } else if (bindResult.reason === 'no_proposal') {
      // No proposal found — fall through to normal LLM flow
      console.log(`[${agentId}] APPROVAL_NO_PROPOSAL: thread_ts=${thread_ts}`);
    }
  }

  // ── CK-512: RATE LIMIT GATE ──────────────────────────────────────────────
  const rateLimitCheck = rateLimiter.checkRateLimit(agentId);
  if (!rateLimitCheck.allowed) {
    console.error(`[${agentId}] RATE_LIMITED: ${rateLimitCheck.reason} — ${rateLimitCheck.detail}`);
    auditLogger.governanceBlocked(agentId, `RATE_LIMITED: ${rateLimitCheck.reason}`, 'ck-512-rate-limiter', null);
    return res.status(429).json({
      error: 'rate_limited',
      reason: rateLimitCheck.reason,
      detail: rateLimitCheck.detail,
      retry_after_ms: rateLimitCheck.retryAfterMs || null,
    });
  }

  // ── STEP 3: HARD SCOPE GATE ────────────────────────────────────────────────
  // Block out-of-scope topics for work4mesoon before calling LLM
  const scopeCheck = capValidator.isScopedOutOfBounds(agentId, text);
  if (scopeCheck && scopeCheck.blocked) {
    console.log(`[${agentId}] OUT_OF_SCOPE: topic="${scopeCheck.topic}"`);
    // CK-610: log governance block
    auditLogger.governanceBlocked(agentId, `OUT_OF_SCOPE: topic=${scopeCheck.topic}`, 'scope-gate', null);
    return res.json({ text: `OUT_OF_SCOPE` });
  }

  // ── STEP 5: SECRET REQUEST BLOCKER ─────────────────────────────────────────
  // Detect if agent is asking user to paste secrets
  const secretCheck = capValidator.detectSecretRequest(text);
  if (secretCheck && secretCheck.blocked) {
    console.log(`[${agentId}] SECRET_REQUEST_DETECTED: ${secretCheck.reason}`);
    // CK-610: log governance block
    auditLogger.governanceBlocked(agentId, 'SECRET_REQUEST_DETECTED', 'secret-blocker', null);
    return res.json({ text: `BLOCK — Do not paste secrets into Slack. Store secrets in /opt/openclaw.env (or your chosen secrets path) and confirm once stored.` });
  }

  // ── CK-2234-C: Tiered daily budget enforcement gate ────────────────────────
  {
    var _dk = _hktDayKey();
    var _de = _fanoutLedger[_dk];
    var _gs = _de ? _de.global.totalSpend : 0;
    var _as = (_de && _de.perAgent[agentId]) ? _de.perAgent[agentId].spend : 0;
    var _at = getAgentTier(agentId);
    var _tc = getAgentDailyBudget(agentId);
    if (BUDGET_CONFIG.hardEnforcement && _gs >= GLOBAL_DAILY_CAP) {
      console.error('[GLOBAL] GLOBAL_DAILY_BUDGET_EXCEEDED: spent=$' + _gs.toFixed(4) + ' cap=$' + GLOBAL_DAILY_CAP.toFixed(2));
      auditLogger.governanceBlocked(agentId, 'GLOBAL_DAILY_BUDGET_EXCEEDED: $' + _gs.toFixed(4) + ' of $' + GLOBAL_DAILY_CAP.toFixed(2), 'ck-2234-c-global', null);
      fanoutOpts.fanout_blocked_reason = 'GLOBAL_DAILY_BUDGET_EXCEEDED';
      return res.status(429).json({
        error:       'router_rate_limit',
        reason:      'global_daily_budget_exceeded',
        globalSpend: parseFloat(_gs.toFixed(4)),
        cap:         GLOBAL_DAILY_CAP,
        retry_after_ms: null,
      });
    }
    if (BUDGET_CONFIG.hardEnforcement && isFinite(_tc) && _as >= _tc) {
      console.error('[' + agentId + '] AGENT_DAILY_BUDGET_EXCEEDED: spent=$' + _as.toFixed(4) + ' cap=$' + _tc.toFixed(2) + ' tier=' + _at);
      auditLogger.governanceBlocked(agentId, 'AGENT_DAILY_BUDGET_EXCEEDED: $' + _as.toFixed(4) + ' of $' + _tc.toFixed(2) + ' tier=' + _at, 'ck-2234-c-agent', null);
      fanoutOpts.fanout_blocked_reason = 'AGENT_DAILY_BUDGET_EXCEEDED';
      return res.status(429).json({
        error:          'router_rate_limit',
        reason:         'agent_daily_budget_exceeded',
        agentId:        agentId,
        tier:           _at,
        cap:            _tc,
        agentSpend:     parseFloat(_as.toFixed(4)),
        requestsToday:  (_de && _de.perAgent[agentId]) ? (_de.perAgent[agentId].requestCount || 0) : 0,
        msUntilReset:   _msUntilNextHktNoon(),
        retry_after_ms: null,
      });
    }
    var _bbSoft = isFinite(_tc) ? _tc * BUDGET_CONFIG.softPct : GLOBAL_DAILY_CAP * BUDGET_CONFIG.softPct;
    if (_as >= _bbSoft) {
      console.warn('[' + agentId + '] DAILY_BUDGET_SOFT_WARN: spent=$' + _as.toFixed(4) + ' softLimit=$' + _bbSoft.toFixed(4) + ' tier=' + _at);
      fanoutOpts._budgetThreshold = 'soft';
    }
  }

  // ── Diagnostic tracking — declared outside try so catch can read them ───────
  let _diagToolRounds = 0;
  let _diagLastTool = null;
  let _diagPhase = 'init'; // init → build_prompt → first_api_call → tool_loop → response

  try {
    let systemPrompt;
    // Build image-aware user message
    let userContent = text;
    if (images && images.length > 0) {
      const imageBlocks = images.map(img => ({ type: img.type, source: img.source }));
      const diskPaths = images.filter(img => img._disk_path).map(img => img._disk_path + ' (' + (img._filename || 'image') + ')');
      const pathNote = diskPaths.length > 0
        ? '\n\n[SYSTEM: Image file(s) saved to disk: ' + diskPaths.join(', ') + '. Use notion_upload_image with these paths to upload to Notion.]'
        : '';
      const textStr = (text || '').trim();
      const textBlock = (textStr + pathNote).trim();
      // Only append a text block if there is actual text to say
      userContent = textBlock.length > 0
        ? [...imageBlocks, { type: 'text', text: textBlock }]
        : imageBlocks;
    }
    // PCT-GFIX-001: Inject stuck-loop alert into user message if agent has looped without tools
    if (thread_ts) {
      const _slKey = `${agentId}:${thread_ts}`;
      const _slState = stuckLoopState.get(_slKey) || { stuckRound: 0 };
      if (_slState.stuckRound >= 2) {
        const _slMsg = `\n\n[ROUTER ALERT: You have responded ${_slState.stuckRound} times to this thread without calling any tools. If you cannot complete this task, create a Blocked Notion task immediately and stop promising.]`;
        if (typeof userContent === 'string') {
          userContent = userContent + _slMsg;
        } else if (Array.isArray(userContent)) {
          const _slBlocks = userContent.slice();
          const _slTxtIdx = _slBlocks.reduceRight((a, b, i) => a === -1 && b.type === 'text' ? i : a, -1);
          if (_slTxtIdx >= 0) {
            _slBlocks[_slTxtIdx] = { type: 'text', text: _slBlocks[_slTxtIdx].text + _slMsg };
          } else {
            _slBlocks.push({ type: 'text', text: _slMsg });
          }
          userContent = _slBlocks;
        }
        console.log(`[${agentId}] STUCK_LOOP_ALERT: thread_ts=${thread_ts} stuckRound=${_slState.stuckRound}`);
      }
    }
    // CK-PAPERCLIP: Log history size for cost monitoring
    const _histLen = Array.isArray(history) ? history.length : 0;
    if (_histLen > 0) console.log(`[${agentId}] HISTORY_SIZE: ${_histLen} messages`);
    let messages = sanitizeMessages([
      ...(Array.isArray(history) && history.length > 0 ? history : []),
      { role: 'user', content: userContent }
    ]);

    // ── Fleet-wide checkpoint + scope gate integration ───────────────────────
    const taskId = inferTaskId(agentId, text);
    let activeCheckpoint = null;

    if (taskId) {
      activeCheckpoint = await readCheckpoint(taskId);

      // Scope violation check — log but don't block
      const memScope = activeCheckpoint?.memory_scope || agentId;
      const violations = detectScopeViolation(messages, memScope);
      if (violations.length > 0) {
        console.warn(`[SCOPE GATE] ${agentId}/${taskId}: ${violations.length} violation(s):`, violations);
      }

      // Build checkpoint-hydrated system prompt
      const baseSoul = getAgentContext(agentId);
      systemPrompt = await buildSystemPrompt(taskId, baseSoul);

      // Compact thread if long, injecting checkpoint state
      const compactionTemplate = getCompactionTemplate(agentId);
      messages = compactThread(messages, activeCheckpoint, compactionTemplate);
    } else {
      systemPrompt = getAgentContext(agentId);
    }

    const capabilities = capValidator.getCapabilities(agentId);
    const capabilityString = capValidator.buildCapabilityString(agentId);

    // ── STEP 1: Inject capability manifest into system prompt ────────────────
    const enhancedSystemPrompt = systemPrompt + '\n\n' + capabilityString + '\n\n## Tool Usage\nYou have tools available: ' + TOOL_DEFINITIONS.map(t => t.name).join(', ') + '. When you need to list files, read file contents, search, or check system status, use shell_exec (allowed: ls, cat, pwd, find, grep, wc, head, tail, echo, ps, df, du). For fleet-wide diagnostics, you may propose using run_fleet_tool (runs approved scripts like fleet-test-runner and always requires human confirmation). When creating a task use create_notion_task. When updating or adding notes to an existing task use update_notion_task with the task_id directly — do NOT search first. When marking a task done/complete use mark_task_complete with the task_id directly — do NOT search first. When the user asks you to search, create pages, append content, create a task, or look something up — call the appropriate tool immediately. For Slack messages use send_slack_message; to read channel history use read_slack_channel. Do not describe what you will do. Just do it.\n\n## Tool Efficiency Policy — MANDATORY\nEvery tool call costs money and time. Follow these rules on every session:\n\n**web_search:** Plan ALL your research queries before calling any of them. Use a maximum of 4 web_search calls per session. Write broader, more targeted queries rather than many narrow ones. If you find yourself wanting a 5th search, synthesise from what you already have.\n\n**read_vault:** Read your vault index (read_vault with agent_id only) ONCE per session at startup. If the vault index is already in this conversation, do NOT call read_vault for the index again. You may read up to 2 specific vault files (filepath) per session.\n\n**create_notion_task:** Create tasks only for real actionable deliverables. Maximum 4 tasks per session unless the task explicitly requires a project breakdown.\n\n**General rule:** Before calling any tool, ask yourself: Is this information already in the current conversation? If yes, do not call the tool.\n\n## Slack Link & URL Formatting — CRITICAL\nChris is often on mobile and cannot click broken links. Follow these rules for every message:\n1. NEVER wrap a URL in markdown bold or italic. Do NOT write **https://...** or *https://...*. The asterisks become part of the URL and break it.\n2. Whenever you include any URL (Notion, Google, image, form, etc.), use Slack link format: <url|display text>. Example: <https://www.notion.so/abc123|Lex Fridman Research Page>.\n3. Whenever you mention a Notion task by ID (e.g. PCT-503, HDC-056), format it as: <https://www.notion.so/search?q=PCT-503|PCT-503>.\n4. Never write a bare URL or bare task ID — always wrap in <url|text> format.\n5. When you create a Notion page and report it back, give the direct page URL only — no bold, no markdown around it.\n\n## Notion Page — Do NOT Duplicate\nIf Chris says a Notion page link is not working or cannot be found, NEVER create a new page. The page almost certainly exists — the link was just broken by formatting. Instead: (1) confirm the page still exists using your Notion tool, (2) resend the correct URL in proper <url|text> format, (3) also give the parent page URL so Chris can navigate there manually if needed. Only create a new page if you have confirmed via the Notion API that the original page was actually deleted.';

    // ── GSTACK Ph1-T3: GBrain context injection (pilot: cransford) ──────────
    let finalSystemPrompt = enhancedSystemPrompt;
    if (capabilities.gbrain) {
      try {
        const brainCtx = await Promise.race([
          gbrain.readPage('openclaw/' + agentId + '-context'),
          new Promise((_, rej) => setTimeout(() => rej(new Error('gbrain_timeout')), 3000))
        ]);
        if (brainCtx) {
          finalSystemPrompt += '\n\n## Brain Context (GBrain)\n' + brainCtx;
          console.log(`[GBRAIN] ${agentId} READ ok — injected brain context`);
        }
      } catch (e) {
        if (e.message === 'gbrain_timeout') {
          console.log(`[GBRAIN] ${agentId} TIMEOUT — skipped context injection`);
        } else if (e.message && !e.message.includes('Command failed')) {
          console.error(`[GBRAIN] ${agentId} READ error: ${e.message}`);
        }
      }
    }

    // ── STEP 4: Detect DM protocol mode (ACK REQUIRED, etc.) ────────────────
    const protocolMode = capValidator.detectProtocolMode(text);

    // [CK-2057 DISABLED] // ── OpenRouter routing: testingnt69 uses Qwen via OpenRouter ─────────────
    // [CK-2057 DISABLED] if (agentId === 'testingnt69') {
    // [CK-2057 DISABLED] try {
    // [CK-2057 DISABLED] const oaiMessages = [
    // [CK-2057 DISABLED] { role: 'system', content: enhancedSystemPrompt },
    // [CK-2057 DISABLED] ...messages.map(m => ({
    // [CK-2057 DISABLED] role: m.role,
    // [CK-2057 DISABLED] content: Array.isArray(m.content)
    // [CK-2057 DISABLED] ? m.content.filter(b => b.type === 'text').map(b => b.text).join('\n')
    // [CK-2057 DISABLED] : (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))
    // [CK-2057 DISABLED] }))
    // [CK-2057 DISABLED] ];
    // [CK-2057 DISABLED] const orResponse = await openrouterClient.chat.completions.create({
    // [CK-2057 DISABLED] model: 'qwen/qwen-2.5-coder-32b-instruct',
    // [CK-2057 DISABLED] messages: oaiMessages,
    // [CK-2057 DISABLED] });
    // [CK-2057 DISABLED] let replyText = orResponse.choices[0]?.message?.content || 'No response generated.';
    // [CK-2057 DISABLED] const execCheck = capValidator.detectFalseExecutionClaim(replyText, agentId, capabilities);
    // [CK-2057 DISABLED] if (execCheck && execCheck.blocked) {
    // [CK-2057 DISABLED] replyText = 'UNVERIFIED — This agent does not have shell/filesystem execution capability in this runtime. I cannot claim system changes.';
    // [CK-2057 DISABLED] }
    // [CK-2057 DISABLED] const secretResponseCheck = capValidator.detectSecretRequest(replyText);
    // [CK-2057 DISABLED] if (secretResponseCheck && secretResponseCheck.blocked) {
    // [CK-2057 DISABLED] replyText = 'BLOCK — Do not ask users to paste secrets into Slack. Store secrets in /opt/openclaw.env (or your chosen secrets path) and confirm once stored.';
    // [CK-2057 DISABLED] }
    // [CK-2057 DISABLED] if (protocolMode && protocolMode.enforced) {
    // [CK-2057 DISABLED] replyText = capValidator.enforceProtocolResponse(replyText, protocolMode);
    // [CK-2057 DISABLED] }
    // [CK-2057 DISABLED] rateLimiter.recordTaskOutcome(agentId, { success: true, cost_usd: 0 });
    // [CK-2057 DISABLED] return res.json({ text: replyText });
    // [CK-2057 DISABLED] } catch (error) {
    // [CK-2057 DISABLED] console.error('[OPENROUTER] Failed, falling back to Anthropic:', error.message);
    // [CK-2057 DISABLED] // Fall through to Anthropic call below
    // [CK-2057 DISABLED] }
    // [CK-2057 DISABLED] }

    const searchForced = detectSearchIntent(text);
    if (searchForced) console.log(`[${agentId}] SEARCH_INTENT detected, forcing web_search tool_choice`);

    // DEBUG: log image content structure
    if (images && images.length > 0) {
      const lastMsg = messages[messages.length - 1];
      const contentTypes = Array.isArray(lastMsg.content) ? lastMsg.content.map(b => b.type + (b.source ? ':' + b.source.type + ':' + b.source.media_type + ':b64len=' + (b.source.data || '').length : '')) : [typeof lastMsg.content];
      console.log(`[${agentId}] IMAGE_DEBUG: msgs=${messages.length} lastRole=${lastMsg.role} contentBlocks=${JSON.stringify(contentTypes)}`);
    }

    // ── CK-2234 Phase B: Execute fanout if fanout_plan provided in request body ──
    var _fanoutPlan = Array.isArray(req.body.fanout_plan) ? req.body.fanout_plan : null;
    if (_fanoutPlan && _fanoutPlan.length > 0) {
      fanoutOpts.fanout_requested = _fanoutPlan.length;
      if (FANOUT_CONFIG.disabled) {
        fanoutOpts.fanout_blocked_reason = 'FANOUT_DISABLED';
        console.log('[FANOUT] ' + agentId + ': disabled, requested=' + _fanoutPlan.length);
      } else {
        var _fanoutResult = await executeFanout({
          agentId:                agentId,
          children:               _fanoutPlan,
          parentEstimatedCostUsd: 0.10,
        });
        fanoutOpts.fanout_executed       = _fanoutResult.executed;
        fanoutOpts.fanout_blocked_reason = _fanoutResult.blocked_reason || fanoutOpts.fanout_blocked_reason;
        fanoutOpts._childrenResults      = _fanoutResult.children_results;
        fanoutOpts._totalChildCostUsd    = _fanoutResult.total_child_cost_usd;
        if (_fanoutResult.executed > 0) {
          // Inject child results as additional context into the last user message
          var _childCtxLines = _fanoutResult.children_results
            .filter(function(c) { return c.status === 'ok' && c.response; })
            .map(function(c, i) {
              return '[Child task ' + (i+1) + (c.targetAgentId !== agentId ? ' (' + c.targetAgentId + ')' : '') + ': ' + c.prompt_summary + ']\n' + c.response;
            });
          if (_childCtxLines.length > 0) {
            var _childCtx = '\n\n[FANOUT CONTEXT — ' + _fanoutResult.executed + ' child task(s) completed:]\n' + _childCtxLines.join('\n\n---\n\n');
            var _lastFOMsg = messages[messages.length - 1];
            if (_lastFOMsg && _lastFOMsg.role === 'user') {
              var _newFOMsg;
              if (typeof _lastFOMsg.content === 'string') {
                _newFOMsg = { role: 'user', content: _lastFOMsg.content + _childCtx };
              } else if (Array.isArray(_lastFOMsg.content)) {
                var _foBlocks = _lastFOMsg.content.slice();
                var _foTxtIdx = -1;
                for (var _foi = _foBlocks.length - 1; _foi >= 0; _foi--) {
                  if (_foBlocks[_foi].type === 'text') { _foTxtIdx = _foi; break; }
                }
                if (_foTxtIdx >= 0) {
                  _foBlocks[_foTxtIdx] = { type: 'text', text: _foBlocks[_foTxtIdx].text + _childCtx };
                } else {
                  _foBlocks.push({ type: 'text', text: _childCtx.trimStart() });
                }
                _newFOMsg = { role: 'user', content: _foBlocks };
              } else {
                _newFOMsg = { role: 'user', content: (text || '') + _childCtx };
              }
              messages = messages.slice(0, -1).concat([_newFOMsg]);
            }
          }
          console.log('[FANOUT] ' + agentId + ': executed=' + _fanoutResult.executed + '/' + _fanoutPlan.length + ' child_cost=$' + _fanoutResult.total_child_cost_usd.toFixed(4));
        } else if (_fanoutResult.blocked_reason) {
          console.warn('[FANOUT] ' + agentId + ': blocked by ' + _fanoutResult.blocked_reason);
        }
      }
    }

    _diagPhase = 'first_api_call';
    // OC-032: Experiment assignment — deterministic, config-driven
    const _convId = req.body?.conversation_id || req.body?.correlation_id || req.body?.user || agentId;
    const _expResult = execPolicy.resolveExperiment(agentId, _convId);
    let _agentModel = _expResult ? _expResult.effective_model : getAgentModel(agentId);
    const _toolCapOverride = _expResult ? _expResult.effective_tool_round_cap : null;

    // ── CK-MODEL-FLEET-003: Phase 3 model resolution ─────────────────────────
    // Priority (highest wins):
    //   1. Conflict: both [SONNET_REQUIRED] + [HAIKU_ONLY] → Sonnet (safety) + warn
    //   2. [SONNET_REQUIRED]  → Sonnet (force, overrides everything)
    //   3. [HAIKU_ONLY]       → Haiku (force, suppresses auto-escalation below)
    //   4. token_estimate > threshold → Sonnet (auto-escalate)
    //   5. task_type in escalation list → Sonnet (auto-escalate)
    //   6. Experiment assignment (from OC-032)
    //   7. Config / tier-based / fleet default (from 001-P2 + 002)
    //
    // Token estimation: chars/4 is conservative (tends to undercount actual tokens).
    // If this estimate exceeds the threshold, actual tokens are very likely above it too.
    // Includes current message + all history turns.

    const _sonnetModel    = 'claude-sonnet-4-6';
    const _haikuModel     = 'claude-haiku-4-5-20251001';
    const _textStr        = text || '';
    const _hasSonnetTag   = _textStr.includes('[SONNET_REQUIRED]');
    const _hasHaikuTag    = _textStr.includes('[HAIKU_ONLY]');
    const _taskType       = req.body.task_type || null;

    const _historyChars   = Array.isArray(history) ? history.reduce((acc, msg) => {
      if (typeof msg.content === 'string') return acc + msg.content.length;
      if (Array.isArray(msg.content)) return acc + msg.content.reduce((a, b) => a + ((b.text || '')).length, 0);
      return acc;
    }, 0) : 0;
    const _estTokens      = Math.ceil((_textStr.length + _historyChars) / 4);

    const _esc            = execPolicy.getEscalationConfig();
    const _tokenThreshold = _esc.token_threshold;   // default 4000
    const _escalTaskTypes = _esc.task_types;        // Set<string>, hot-reloaded

    if (_hasSonnetTag && _hasHaikuTag) {
      // Conflict: both force-tags present. Sonnet wins — cost savings never outrank safety.
      console.warn(`[${agentId}] MODEL_CONFLICT: [SONNET_REQUIRED]+[HAIKU_ONLY] both present — Sonnet wins (safety over cost)`);
      _agentModel = _sonnetModel;
    } else if (_hasSonnetTag) {
      console.log(`[${agentId}] MODEL_RESOLVED: sonnet (tag: [SONNET_REQUIRED])`);
      _agentModel = _sonnetModel;
    } else if (_hasHaikuTag) {
      // Force Haiku and suppress all auto-escalation triggers below.
      // Does not override an explicit per-agent Sonnet config assignment.
      if (_agentModel === _sonnetModel) {
        console.log(`[${agentId}] MODEL_RESOLVED: sonnet (per-agent config; [HAIKU_ONLY] tag ignored — explicit config assignment takes precedence)`);
      } else {
        console.log(`[${agentId}] MODEL_RESOLVED: haiku (tag: [HAIKU_ONLY], auto-escalation suppressed, est_tokens=${_estTokens})`);
        _agentModel = _haikuModel;
      }
    } else if (_estTokens > _tokenThreshold) {
      console.log(`[${agentId}] MODEL_RESOLVED: sonnet (auto-escalate: token_estimate=${_estTokens} > ${_tokenThreshold})`);
      _agentModel = _sonnetModel;
    } else if (_taskType && _escalTaskTypes.has(_taskType)) {
      console.log(`[${agentId}] MODEL_RESOLVED: sonnet (auto-escalate: task_type=${_taskType})`);
      _agentModel = _sonnetModel;
    } else if (_expResult) {
      console.log(`[${agentId}] EXPERIMENT: id=${_expResult.experiment_id} group=${_expResult.experiment_group} model=${_agentModel} cap=${_toolCapOverride}`);
    } else {
      console.log(`[${agentId}] MODEL_RESOLVED: ${_agentModel === _sonnetModel ? 'sonnet' : 'haiku'} (${_agentModel !== DEFAULT_MODEL ? 'tiered' : 'fleet-default'})`);
    }
    let response;
    try {
      response = await client.messages.create({
        model: _agentModel,
        max_tokens: 8192,
        system: [{ type: 'text', text: finalSystemPrompt || enhancedSystemPrompt, cache_control: { type: 'ephemeral' } }],
        tools: TOOL_DEFINITIONS,
        tool_choice: searchForced ? { type: 'tool', name: 'web_search' } : { type: 'auto' },
        messages
      });
    } catch (apiErr) {
      _rlog('ROUTER_ERROR', `anthropic-api-call: ${apiErr.message} status=${apiErr.status || 'n/a'}`);
      throw apiErr;
    }

    console.log(JSON.stringify({ event: 'prompt_cache_applied', agent: agentId, model: _agentModel, cached_system_prompt: true }));
    costAlerts.costEventAlert('prompt_cache_applied', { agent: agentId, model: _agentModel });
    console.log(`[${agentId}] stop_reason=${response.stop_reason} content_types=${response.content.map(b => b.type).join(',')}`);

    // CK-2233: Accumulate usage across all API calls
    const modelUsed = _agentModel; // from per-agent model map
    let totalUsage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    let toolRoundsCompleted = 0;
    if (response.usage) {
      totalUsage.input_tokens  += response.usage.input_tokens  || 0;
      totalUsage.output_tokens += response.usage.output_tokens || 0;
      totalUsage.cache_read_input_tokens      += response.usage.cache_read_input_tokens      || 0;
      totalUsage.cache_creation_input_tokens  += response.usage.cache_creation_input_tokens  || 0;
    }
    // Haiku fallback: if tiered to Haiku and response is empty/refusal, escalate to Sonnet
    if (execPolicy.isHaikuFallbackEnabled(agentId) && _agentModel !== DEFAULT_MODEL) {
      const _haikuText = response.content ? response.content.filter(b => b.type === 'text').map(b => b.text).join('') : '';
      const _haikuRefusal = !_haikuText && response.stop_reason !== 'tool_use';
      if (_haikuRefusal) {
        console.warn(`[${agentId}] HAIKU_FALLBACK: empty response from ${_agentModel}, escalating to ${DEFAULT_MODEL}`);
        const _fallbackResp = await client.messages.create({
          model: DEFAULT_MODEL,
          max_tokens: 8192,
          system: [{ type: 'text', text: finalSystemPrompt || enhancedSystemPrompt, cache_control: { type: 'ephemeral' } }],
          tools: TOOL_DEFINITIONS,
          tool_choice: searchForced ? { type: 'tool', name: 'web_search' } : { type: 'auto' },
          messages
        });
        if (_fallbackResp.usage) {
          totalUsage.input_tokens  += _fallbackResp.usage.input_tokens  || 0;
          totalUsage.output_tokens += _fallbackResp.usage.output_tokens || 0;
          totalUsage.cache_read_input_tokens      += _fallbackResp.usage.cache_read_input_tokens      || 0;
          totalUsage.cache_creation_input_tokens  += _fallbackResp.usage.cache_creation_input_tokens  || 0;
        }
        response = _fallbackResp;
        console.log(`[${agentId}] HAIKU_FALLBACK: escalated to Sonnet, stop_reason=${_fallbackResp.stop_reason}`);
      }
    }

    // ── Handle tool use ─────────────────────────────────────────────────────
    // Agentic tool loop — hard cap reduced from 200; cost guard will stop earlier if needed
    const MAX_TOOL_ROUNDS = Math.min(getAgentMaxToolRounds(agentId), 200); // per-agent cap, ceiling 200
    let loopMessages = [...messages];
    let currentResponse = response;
    // CK-FLEET-COST-002: Per-session vault re-read guard (Step 4)
    const contextVaultFiles = new Set();

    // PCT-630 Phase 2B: SURPRISE_ME atomic gate — Notion write must succeed before Slack fires
    const _isSurpriseMeSession = typeof text === 'string' && text.startsWith('SURPRISE_ME');
    let _surpriseMeNotionWriteOk = false;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      // CK-FLEET-008: max_tokens with valid tool_use blocks → execute them before exiting
      if (currentResponse.stop_reason !== 'tool_use') {
        if (currentResponse.stop_reason === 'max_tokens') {
          const _validTU = currentResponse.content.filter(
            b => b.type === 'tool_use' && b.id && b.name && typeof b.input === 'object' && b.input !== null
          );
          if (_validTU.length > 0) {
            console.warn(`[${agentId}] CK-FLEET-008: max_tokens with ${_validTU.length} valid tool_use blocks — executing before exit`);
            currentResponse = {
              ...currentResponse,
              stop_reason: 'tool_use',
              content: [...currentResponse.content.filter(b => b.type === 'text'), ..._validTU]
            };
          } else {
            break;
          }
        } else {
          break;
        }
      }

      const toolUses = currentResponse.content.filter(b => b.type === 'tool_use');
      const permission = TOOL_PERMISSIONS[toolUses[0].name];

      if (permission !== 'auto') {
        // Non-auto permission — fall through to confirm/blocked handling below
        break;
      }

      _diagPhase = `tool_loop_round_${round+1}`;
      const toolResults = [];
      for (const toolUse of toolUses) {
        const params = { ...toolUse.input, agent_id: agentId };
        _diagLastTool = toolUse.name;
        let result;
        // CK-FLEET-COST-002 Step 4: Vault re-read guard
        // PCT-630 Phase 2B: SURPRISE_ME gate — block Slack if Notion write not yet confirmed
        if (_isSurpriseMeSession && toolUse.name === 'send_slack_message' && !_surpriseMeNotionWriteOk) {
          console.warn(`[PCT-630][${agentId}] SURPRISE_ME gate: blocking send_slack_message — Notion write not yet confirmed`);
          result = { success: false, error: 'PCT-630: SURPRISE_ME gate — Notion memory write must succeed before Slack notification. Write to Notion first, then re-send Slack.' };
        } else if (toolUse.name === 'read_vault' && params.filepath && contextVaultFiles.has(params.filepath)) {
          console.log(JSON.stringify({ event: 'vault_read_guard', agent: agentId, file: params.filepath, action: 'cache_hit' }));
          costAlerts.costEventAlert('vault_read_guard', { agent: agentId, file: params.filepath, action: 'cache_hit' });
          result = { success: true, content: '[already in context — skipped re-read]', cached: true };
        } else {
          try {
            result = await executeTool(toolUse.name, params, agentId);
          } catch (toolErr) {
            console.error(`[${agentId}] TOOL_EXEC_ERROR[${round+1}/${MAX_TOOL_ROUNDS}] ${toolUse.name}: ${toolErr.message}`);
            result = { success: false, error: toolErr.message, tool: toolUse.name };
          }
          if (toolUse.name === 'read_vault' && params.filepath) {
            contextVaultFiles.add(params.filepath);
            console.log(JSON.stringify({ event: 'vault_read_guard', agent: agentId, file: params.filepath, action: 'read' }));
            costAlerts.costEventAlert('vault_read_guard', { agent: agentId, file: params.filepath, action: 'read' });
          }
          // PCT-630 Phase 2B: Track successful Notion write for SURPRISE_ME gate
          if (_isSurpriseMeSession && toolUse.name === 'notion_append_content') {
            if (result && result.success === true && result.appended > 0) {
              _surpriseMeNotionWriteOk = true;
              console.log(`[PCT-630][${agentId}] SURPRISE_ME gate: Notion write confirmed (appended=${result.appended}) — Slack now permitted`);
            }
          }
        }
        // CK-FLEET-COST-002 Step 2: Summarise large tool results before appending to context
        // Truncate very large tool results to prevent context explosion
        // CK-FLEET-COST-002 Step 2: Summarise eligible tool results before context append
        let resultForContext = result;
        const _toolResultText = typeof result === 'object' ? JSON.stringify(result) : String(result);
        try {
          const _summarised = await maybeSummariseToolResult(_toolResultText, toolUse.name, { agent: agentId });
          if (_summarised !== _toolResultText) {
            resultForContext = _summarised; // summarised — use compact version
          }
        } catch (_se) {
          console.error(`[${agentId}] summarise_error: ${_se.message}`);
        }
        const resultJson = typeof resultForContext === 'string' ? resultForContext : JSON.stringify(resultForContext);
        const MAX_TOOL_RESULT_CHARS = 60000; // ~15k tokens; boxing JSON can be huge
        const truncatedResult = resultJson.length > MAX_TOOL_RESULT_CHARS
          ? resultJson.slice(0, MAX_TOOL_RESULT_CHARS) + `\n[TRUNCATED: result was ${resultJson.length} chars, showing first ${MAX_TOOL_RESULT_CHARS}]`
          : resultJson;
        if (resultJson.length > MAX_TOOL_RESULT_CHARS) {
          console.warn(`[${agentId}] TOOL_RESULT_TRUNCATED[${round+1}] ${toolUse.name}: ${resultJson.length} chars → ${MAX_TOOL_RESULT_CHARS}`);
        }
        console.log(`[${agentId}] TOOL_EXEC[${round+1}/${MAX_TOOL_ROUNDS}] ${toolUse.name}: success=${result.success} source=${result.source || 'n/a'} error=${result.error || 'none'} result_chars=${resultJson.length}`);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content: truncatedResult
        });
      }

      loopMessages = [
        ...loopMessages,
        { role: 'assistant', content: currentResponse.content },
        { role: 'user', content: toolResults }
      ];

      _diagPhase = `tool_loop_api_round_${round+1}`;
      // CK-FLEET-COST-002 Step 3: Compress context if too large before API call
      try { loopMessages = await compressConversationHistoryIfNeeded(loopMessages, agentId); } catch (_ce) { /* fail open */ }
      try {
        currentResponse = await client.messages.create({
          model: _agentModel,
          max_tokens: 8192,
          // Use finalSystemPrompt (consistent with first call, enables cache hits)
          system: [{ type: 'text', text: finalSystemPrompt || enhancedSystemPrompt, cache_control: { type: 'ephemeral' } }],
          tools: TOOL_DEFINITIONS,
          messages: loopMessages
        });
      } catch (apiErr) {
        _rlog('ROUTER_ERROR', `anthropic-api-tool-loop round=${round+1}: ${apiErr.message} status=${apiErr.status || 'n/a'}`);
        // Content filtering: sanitize tool results and retry once rather than crashing
        if (apiErr.status === 400 && apiErr.message && apiErr.message.includes('Output blocked by content filtering policy')) {
          console.warn(`[${agentId}] CONTENT_FILTER_RETRY: round=${round+1} — sanitizing tool results and retrying`);
          loopMessages = loopMessages.slice(0, -2);
          const sanitizedResults = toolResults.map(tr => ({
            ...tr,
            content: '[Content filtered by Anthropic safety policy. The search result was blocked. Please try a different query or approach.]'
          }));
          loopMessages = [
            ...loopMessages,
            { role: 'assistant', content: currentResponse.content },
            { role: 'user', content: sanitizedResults }
          ];
          try {
            currentResponse = await client.messages.create({
              model: _agentModel,
              max_tokens: 8192,
              system: [{ type: 'text', text: finalSystemPrompt || enhancedSystemPrompt, cache_control: { type: 'ephemeral' } }],
              tools: TOOL_DEFINITIONS,
              messages: loopMessages
            });
            console.log(`[${agentId}] CONTENT_FILTER_RETRY: succeeded after sanitization round=${round+1}`);
          } catch (retryErr) {
            _rlog('ROUTER_ERROR', `content-filter-retry-failed round=${round+1}: ${retryErr.message}`);
            throw retryErr;
          }
        } else {
          throw apiErr;
        }
      }

      if (currentResponse.usage) {
        totalUsage.input_tokens  += currentResponse.usage.input_tokens  || 0;
        totalUsage.output_tokens += currentResponse.usage.output_tokens || 0;
        totalUsage.cache_read_input_tokens     += currentResponse.usage.cache_read_input_tokens     || 0;
        totalUsage.cache_creation_input_tokens += currentResponse.usage.cache_creation_input_tokens || 0;
      }
      toolRoundsCompleted = round + 1;
      _diagToolRounds = toolRoundsCompleted;
      console.log(`[${agentId}] LOOP_ROUND ${round+1}: stop_reason=${currentResponse.stop_reason} cumulative_input=${totalUsage.input_tokens}`);

      // Cost guard: stop the tool loop if cumulative input tokens exceed threshold
      // 750k input tokens ≈ $2.25 at full price (much less with cache hits)
      const COST_GUARD_INPUT_TOKENS = 750000;
      if (totalUsage.input_tokens > COST_GUARD_INPUT_TOKENS) {
        console.warn(`[${agentId}] COST_GUARD: cumulative input ${totalUsage.input_tokens} exceeded ${COST_GUARD_INPUT_TOKENS} — stopping tool loop at round ${round+1}`);
        break;
      }
    }

    if (currentResponse.stop_reason !== 'tool_use') {
      let replyText = extractText(currentResponse.content) || 'Done.';

      // Governance: detect hallucinated tool completion
      const lastToolResults = loopMessages.filter(m => m.role === 'user' && Array.isArray(m.content)).pop()?.content || [];
      const hallucinationCheck = typeof capValidator.detectHallucinatedToolCompletion === 'function'
        ? capValidator.detectHallucinatedToolCompletion(lastToolResults, replyText)
        : null;
      if (hallucinationCheck) {
        console.log(`[${agentId}] BLOCKED_HALLUCINATED_COMPLETION: ${JSON.stringify(hallucinationCheck.failedTools)} claim="${hallucinationCheck.claim}"`);
        auditLogger.governanceBlocked(agentId, `HALLUCINATED_TOOL_COMPLETION: ${hallucinationCheck.failedTools.map(t => t.error).join('; ')}`, 'tool-completion-validator', null);

        // Auto-retry: ask LLM to acknowledge the failure honestly
        const failedSummary = hallucinationCheck.failedTools.map(t => `${t.tool_use_id}: ${t.error}`).join(', ');
        const correctionMessages = [
          ...loopMessages,
          { role: 'assistant', content: currentResponse.content },
          { role: 'user', content: [{ type: 'text', text: `GOVERNANCE CORRECTION: Your previous tool call failed with: ${failedSummary}. You responded "${hallucinationCheck.claim}" which incorrectly claims success. Acknowledge the failure honestly and suggest alternatives to the user.` }] }
        ];
        try {
          const retryResponse = await client.messages.create({
            model: _agentModel,
            max_tokens: 8192,
            system: [{ type: 'text', text: finalSystemPrompt || enhancedSystemPrompt, cache_control: { type: 'ephemeral' } }],
            tools: TOOL_DEFINITIONS,
            tool_choice: { type: 'auto' },
            messages: correctionMessages
          });
          const retryText = extractText(retryResponse.content);
          if (retryText) {
            console.log(`[${agentId}] HALLUCINATION_AUTO_RETRY: corrected response (${retryText.length} chars)`);
            replyText = retryText;
          }
        } catch (retryErr) {
          console.error(`[${agentId}] HALLUCINATION_RETRY_FAILED: ${retryErr.message}`);
          replyText = `Tool execution failed: ${failedSummary}. I was unable to complete this request. Please check the tool configuration or try an alternative approach.`;
        }
      }

      // PCT-GFIX-001: Update stuck-loop state — end_turn path
      if (thread_ts) {
        const _slKey = `${agentId}:${thread_ts}`;
        if (toolRoundsCompleted > 0) {
          stuckLoopState.delete(_slKey);
          console.log(`[${agentId}] STUCK_LOOP_RESET: thread_ts=${thread_ts} (tools called)`);
        } else {
          const _slPrev = stuckLoopState.get(_slKey) || { stuckRound: 0 };
          const _slNext = _slPrev.stuckRound + 1;
          stuckLoopState.set(_slKey, { stuckRound: _slNext });
          console.log(`[${agentId}] STUCK_LOOP_INC: thread_ts=${thread_ts} stuckRound=${_slNext}`);
        }
      }
      return finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, { text: replyText }, currentResponse.stop_reason, toolRoundsCompleted, fanoutOpts);
    }

    // If we exited the loop but still have tool_use, handle by exit reason
    if (currentResponse.stop_reason === 'tool_use') {
      const toolUses = currentResponse.content.filter(b => b.type === 'tool_use');
      const permission = TOOL_PERMISSIONS[toolUses[0].name];
      // PCT-GFIX-001: Agent called (or tried to call) a tool — reset stuck counter
      if (thread_ts) { stuckLoopState.delete(`${agentId}:${thread_ts}`); }

      if (permission === 'confirm') {
        const confirmId = Date.now().toString();
        const toolName = toolUses[0].name;                               // FIX 3a
        const toolParams = { ...toolUses[0].input, agent_id: agentId }; // FIX 3b
        pendingConfirmations[confirmId] = { agentId, toolName, params: toolParams, timestamp: Date.now() };
        saveConfirmations(pendingConfirmations);
        // CK-610: log that approval has been requested for this tool action
        auditLogger.approvalRequested(agentId, `${toolName}: ${JSON.stringify(toolParams).slice(0, 200)}`, channel, thread_ts, confirmId);
        const preview = extractText(response.content);
        const _paramsJson = JSON.stringify(toolParams, null, 2);
        const _paramsDisplay = _paramsJson.length > 1500 ? _paramsJson.slice(0, 1500) + '\n… (truncated)' : _paramsJson;
        const _TOOL_LABELS = {
          runway_generate_video:  'Generate an AI video clip via Runway ML',
          shell_exec:             'Execute a shell command on the fleet server',
          run_fleet_tool:         'Run a fleet-wide diagnostic or approved script',
          send_slack_message:     'Send a message to a Slack channel',
          create_notion_task:     'Create a new task in Notion',
          update_notion_task:     'Update an existing Notion task',
          mark_task_complete:     'Mark a Notion task as complete',
          read_slack_channel:     'Read messages from a Slack channel',
          write_file:             'Write a file to the fleet server',
          delete_file:            'Delete a file from the fleet server',
        };
        const _toolLabel = _TOOL_LABELS[toolName] || toolName.replace(/_/g, ' ').replace(/\b\w/g, function(c) { return c.toUpperCase(); });
        const _agentDisplay = agentId.charAt(0).toUpperCase() + agentId.slice(1);
        const _now = new Date();
        const _dateHKT = _now.toLocaleString('en-GB', {
          timeZone: 'Asia/Hong_Kong',
          weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
          hour: '2-digit', minute: '2-digit', hour12: false
        }) + ' HKT';
        const _approveEffect = preview ? preview.slice(0, 400) : 'Execute: ' + _toolLabel;

        // Build pretty params display — pull prompt out as readable text,
        // show technical params as a field grid, drop redundant agent_id
        const _dispParams = Object.assign({}, toolParams);
        delete _dispParams.agent_id;
        const _prompt = _dispParams.prompt ? String(_dispParams.prompt) : null;
        if (_prompt !== null) delete _dispParams.prompt;
        const _otherEntries = Object.entries(_dispParams);
        const _paramBlocks = [];
        if (_prompt) {
          _paramBlocks.push({
            type: 'section',
            text: { type: 'mrkdwn', text: '*Prompt*\n' + _prompt.slice(0, 2800) }
          });
        }
        if (_otherEntries.length > 0) {
          var _fields = _otherEntries.slice(0, 10).map(function(e) {
            return { type: 'mrkdwn', text: '*' + e[0] + '*\n`' + String(e[1]).slice(0, 300) + '`' };
          });
          if (_fields.length === 1) _fields.push({ type: 'mrkdwn', text: '​' }); // Slack needs ≥2 fields
          _paramBlocks.push({ type: 'section', fields: _fields });
        }
        if (_paramBlocks.length === 0) {
          _paramBlocks.push({
            type: 'section',
            text: { type: 'mrkdwn', text: '*Parameters*\n```\n' + _paramsDisplay + '\n```' }
          });
        }

        const _confirmBlocks = [
          {
            type: 'header',
            text: { type: 'plain_text', text: '⚠️  Action requires your approval', emoji: true }
          },
          {
            type: 'section',
            fields: [
              { type: 'mrkdwn', text: '*Agent*\n' + _agentDisplay },
              { type: 'mrkdwn', text: '*Date & Time*\n' + _dateHKT }
            ]
          },
          {
            type: 'section',
            fields: [
              { type: 'mrkdwn', text: '*Permission required for*\n' + _toolLabel },
              { type: 'mrkdwn', text: '*Tool*\n`' + toolName + '`' }
            ]
          },
          {
            type: 'section',
            text: { type: 'mrkdwn', text: '*If you approve, the agent will:*\n' + _approveEffect }
          },
        ].concat(_paramBlocks).concat([
          { type: 'divider' },
          {
            type: 'actions',
            block_id: 'confirm_' + confirmId,
            elements: [
              {
                type: 'button',
                text: { type: 'plain_text', text: '✅  Approve', emoji: true },
                style: 'primary',
                action_id: 'approve_req-' + confirmId,
                value: confirmId
              },
              {
                type: 'button',
                text: { type: 'plain_text', text: '❌  Deny', emoji: true },
                style: 'danger',
                action_id: 'reject_req-' + confirmId,
                value: confirmId
              }
            ]
          }
        ]);
        return finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, {
          text: '⚠️ ' + _agentDisplay + ' requires approval to run ' + toolName + ' — tap Approve or Deny.',
          blocks: _confirmBlocks
        }, undefined, undefined, fanoutOpts);
      } else if (permission === 'auto') {
        // MAX_TOOL_ROUNDS exhausted — hit the round cap, not a permission block
        _rlog('ROUTER_MAX_ROUNDS', `tool=${toolUses[0].name} rounds=${toolRoundsCompleted}`);
        console.log(`[${agentId}] MAX_TOOL_ROUNDS: completed ${toolRoundsCompleted} rounds, still wanted ${toolUses[0].name}`);
        return finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, {
          text: `I completed ${toolRoundsCompleted} operations but hit the ${MAX_TOOL_ROUNDS}-round execution limit. The task may be partially done — check Notion for any tasks or pages created. Send another message to continue.`
        }, 'max_rounds', toolRoundsCompleted, fanoutOpts);
      } else {
        // Unknown or truly blocked permission — log and return error
        _rlog('ROUTER_EARLY_RETURN_NO_RESPONSE', `tool-permission-unhandled: tool=${toolUses[0].name} permission=${permission}`);
        return finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, {
          text: `This action (${toolUses[0].name}) is not permitted for this agent.`
        }, 'blocked_tool', toolRoundsCompleted, fanoutOpts);
      }
    }

    // ── Normal text response ────────────────────────────────────────────────
    let replyText = extractText(currentResponse.content);

    // ── STEP 2: Response validator — block false execution claims ───────────
    if (replyText) {
      const execCheck = capValidator.detectFalseExecutionClaim(replyText, agentId, capabilities);
      if (execCheck && execCheck.blocked) {
        console.log(`[${agentId}] BLOCKED_FALSE_EXECUTION: ${execCheck.reason} — pattern="${execCheck.pattern}"`);
        // CK-610: log governance block on false execution claim
        auditLogger.governanceBlocked(agentId, `FALSE_EXECUTION_CLAIM: ${execCheck.reason}`, 'response-validator', null);
        replyText = 'UNVERIFIED — This agent does not have shell/filesystem execution capability in this runtime. I cannot claim system changes.';
      }

      // ── STEP 5B: Secret blocker on agent response ──────────────────────────
      const secretResponseCheck = capValidator.detectSecretRequest(replyText);
      if (secretResponseCheck && secretResponseCheck.blocked) {
        console.log(`[${agentId}] BLOCKED_SECRET_REQUEST_IN_RESPONSE`);
        replyText = 'BLOCK — Do not ask users to paste secrets into Slack. Store secrets in /opt/openclaw.env (or your chosen secrets path) and confirm once stored.';
      }

      // ── STEP 4B: Protocol enforcement ──────────────────────────────────────
      if (protocolMode && protocolMode.enforced) {
        replyText = capValidator.enforceProtocolResponse(replyText, protocolMode);
      }
    }

    // ── Fleet-wide router-driven checkpoint write-back ───────────────────────
    if (taskId && replyText) {
      const extracted = extractCheckpointFromResponse(replyText, activeCheckpoint);
      if (extracted) {
        await writeCheckpoint({
          task_id:        taskId,
          project:        activeCheckpoint?.project || agentId,
          agent_id:       agentId,
          owner:          activeCheckpoint?.owner || 'ClaudeKing',
          current_stage:  extracted.current_stage  || activeCheckpoint?.current_stage  || '',
          last_completed: extracted.last_completed || activeCheckpoint?.last_completed || '',
          next_action:    extracted.next_action    || activeCheckpoint?.next_action    || '',
          output_summary: extracted.output_summary || activeCheckpoint?.output_summary || '',
          output_link:    activeCheckpoint?.output_link || '',
          memory_scope:   activeCheckpoint?.memory_scope || agentId,
          status:         'active'
        }).catch(err => console.error('[CHECKPOINT WRITE ERROR]', err));
      }
    }

    // ── GSTACK Ph1-T3: GBrain write-back (pilot: cransford) ────────────────
    if (capabilities.gbrain && replyText) {
      const ts = new Date().toISOString();
      const slug = 'openclaw/' + agentId + '-sessions/' + ts.slice(0, 10) + '-' + Date.now();
      gbrain.writePage(slug, '---\ntype: log\ntitle: ' + agentId + ' Session ' + ts + '\n---\n\n' + (text || '').slice(0, 200) + '\n\n## Response\n' + replyText.slice(0, 1000))
        .then(() => console.log(`[GBRAIN] ${agentId} WRITE ok — ${slug}`))
        .catch(e => console.error(`[GBRAIN] ${agentId} WRITE error: ${e.message}`));
    }

        // CK-512: Record successful task outcome for rate limiting & cost tracking
    if (!replyText) {
      _rlog('ROUTER_INVALID_RESPONSE', `reason=null-reply-text stop_reason=${currentResponse.stop_reason} content_types=${currentResponse.content.map(b => b.type).join(',')}`);
    }
    // PCT-GFIX-001: Fallthrough text path — no tool rounds, increment stuck counter
    if (thread_ts) {
      const _slKey2 = `${agentId}:${thread_ts}`;
      const _slPrev2 = stuckLoopState.get(_slKey2) || { stuckRound: 0 };
      stuckLoopState.set(_slKey2, { stuckRound: _slPrev2.stuckRound + 1 });
      console.log(`[${agentId}] STUCK_LOOP_INC: thread_ts=${thread_ts} stuckRound=${_slPrev2.stuckRound + 1} (fallthrough)`);
    }
    return finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, { text: replyText || 'No response generated.' }, 'end_turn', 0, fanoutOpts);

  } catch (err) {
    _rlog('ROUTER_ERROR', `main-handler phase=${_diagPhase}: ${err.message}`);
    console.error(`[${agentId}] error:`, err.message, err.stack);
    rateLimiter.recordTaskOutcome(agentId, { success: false, cost_usd: (typeof totalUsage !== 'undefined') ? calculateCostUsd(totalUsage, (typeof _agentModel !== 'undefined' ? _agentModel : DEFAULT_MODEL)) : 0 });

    // ── Categorize error for gateway diagnostics ─────────────────────────────
    let errorCategory = 'internal_error';
    let errorDetail = err.message;
    const _errType = (err.error && err.error.type) ? err.error.type : null;
    const _errStatus = err.status || null;

    if (_errStatus === 401 || _errType === 'authentication_error') {
      errorCategory = 'auth_error';
      errorDetail = 'Anthropic API key rejected — check ANTHROPIC_API_KEY in /root/.env';
    } else if (_errStatus === 429 || _errType === 'rate_limit_error') {
      errorCategory = 'anthropic_rate_limit';
      errorDetail = 'Anthropic rate limit hit — wait ~60s then retry';
    } else if (_errStatus === 529 || _errType === 'overloaded_error') {
      errorCategory = 'anthropic_overloaded';
      errorDetail = 'Anthropic API overloaded — retry in 30s';
    } else if ((_errStatus === 400 || _errType === 'invalid_request_error') && err.message && err.message.includes('Output blocked by content filtering policy')) {
      errorCategory = 'content_filtered';
      errorDetail = 'The request was blocked by Anthropic safety filters. Try rephrasing your query to avoid flagged content.';
    } else if ((_errStatus === 400 || _errType === 'invalid_request_error') && err.message && err.message.includes('context_length_exceeded')) {
      errorCategory = 'context_too_large';
      errorDetail = 'Conversation history too long — start a new thread or summarize context';
    } else if (_errStatus === 413 || (err.message && /too large|payload/i.test(err.message))) {
      errorCategory = 'payload_too_large';
      errorDetail = 'Message or attachment too large for the API';
    } else if (err.message && /ECONNREFUSED|ENOTFOUND|network timeout/i.test(err.message)) {
      errorCategory = 'network_error';
      errorDetail = 'Network error contacting Anthropic API — check droplet connectivity';
    } else if (_diagPhase && _diagPhase.startsWith('tool_loop') && _diagLastTool) {
      errorCategory = 'tool_loop_crash';
      errorDetail = `Crashed in tool loop at round ${_diagToolRounds + 1}, last tool: ${_diagLastTool} — ${err.message}`;
    }

    // ── Slack alert for actionable router errors ─────────────────────────────
    sendRouterErrorAlert({
      agentId, phase: _diagPhase, lastTool: _diagLastTool,
      errorCategory, errorDetail, corrId,
    }).catch(() => {});

    res.status(500).json({
      error: errorCategory,
      text: 'Sorry, I encountered an error. Please try again.',
      details: errorDetail,
      agent_id: agentId,
      phase: _diagPhase,
      tool_rounds: _diagToolRounds,
      last_tool: _diagLastTool,
    });
  }
});

// ── Centralized Express error handler ────────────────────────────────────
app.use((err, req, res, next) => {
  const agentId = req.params?.agentId || 'unknown';
  const corrId = req.body?.correlation_id || 'none';
  console.error(`ROUTER_ERROR_HANDLER: [route=${req.method} ${req.path}] [agentId=${agentId}] [corr=${corrId}] ${err.message}`, err.stack);
  sendRouterErrorAlert({
    agentId, phase: 'express_handler', lastTool: null,
    errorCategory: 'internal_error', errorDetail: err.message, corrId,
  }).catch(() => {});
  if (!res.headersSent) {
    res.status(500).json({ error: 'internal_error', message: 'Agent router failed', details: err.message });
  }
});

const { gracefulShutdown, clearStalePort, startupJitter } = require('/opt/shared/port-hygiene');
const PORT = 18800;

async function start() {
  await startupJitter();
  const cleared = await clearStalePort(PORT);
  if (cleared) console.log('[PORT-HYGIENE] Killed stale listener on port ' + PORT);

  const server = app.listen(PORT, () => {
    console.log('Agent router running on port ' + PORT);
    preflight.nucleusLoadCheck();
    console.log('[CK-756] Preflight nucleus check complete');

    const agentDirs = require('fs').readdirSync('/root/rag/agents').filter(d => !d.startsWith('_') && !d.endsWith('.md') && !d.endsWith('.json'));
    contextRestoreAll(agentDirs).then(r => {
      console.log('[T18-CONTEXT-RESTORE] Startup restore complete:', r.restored.length, 'restored,', r.fresh.length, 'fresh,', r.errors.length, 'errors');
      if (r.restored.length > 0) console.log('[T18-CONTEXT-RESTORE] Restored:', r.restored.join(', '));
      if (r.errors.length > 0) console.log('[T18-CONTEXT-RESTORE] Errors:', JSON.stringify(r.errors));
    }).catch(e => console.error('[T18-CONTEXT-RESTORE] Startup restore failed:', e.message));
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error('[PORT] ' + PORT + ' still in use after clearStalePort — exiting for PM2 retry');
      process.exit(1);
    } else {
      console.error('[SERVER ERROR]', err.message);
      process.exit(1);
    }
  });

  gracefulShutdown(server, PORT);
}

start().catch(err => { console.error('[STARTUP FATAL]', err); process.exit(1); });
