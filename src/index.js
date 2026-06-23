// ── Global crash guards (Node v22 kills on unhandled rejection without these) ──
process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err.message, err.stack);
});
process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED REJECTION]', reason && reason.message ? reason.message : reason);
});

require('dotenv').config({ path: '/root/.env' });
if (!process.env.NOTION_TOKEN) console.error('[STARTUP] WARNING: NOTION_TOKEN not loaded — check /root/.env');

// CK-MODEL-FLEET-001-P2: Load model policy at startup
let _modelConfig = null;
try {
  _modelConfig = JSON.parse(require('fs').readFileSync('/opt/agent-router/agent-model-config.json', 'utf8'));
  console.log('[STARTUP] Model config loaded — default:', _modelConfig._default_model, '| haiku agents:', (_modelConfig.haiku || []).length);
} catch (e) {
  console.warn('[STARTUP] WARNING: Could not load agent-model-config.json — all agents will use sonnet:', e.message);
}
function resolveModel(agentId, messageText) {
  if (!_modelConfig) return 'claude-sonnet-4-6';
  if (messageText && messageText.includes('[SONNET_REQUIRED]')) {
    console.log(`[${agentId}] MODEL_RESOLVED: claude-sonnet-4-6 (tag: [SONNET_REQUIRED])`);
    return _modelConfig.model_ids?.sonnet || 'claude-sonnet-4-6';
  }
  if ((_modelConfig.haiku || []).includes(agentId)) {
    const m = _modelConfig.model_ids?.haiku || 'claude-haiku-4-5-20251001';
    console.log(`[${agentId}] MODEL_RESOLVED: ${m} (haiku list)`);
    return m;
  }
  if ((_modelConfig.sonnet || []).includes(agentId)) {
    const m = _modelConfig.model_ids?.sonnet || 'claude-sonnet-4-6';
    console.log(`[${agentId}] MODEL_RESOLVED: ${m} (sonnet list)`);
    return m;
  }
  const m = _modelConfig._default_model || 'claude-sonnet-4-6';
  console.log(`[${agentId}] MODEL_RESOLVED: ${m} (default)`);
  return m;
}
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const fs = require('fs');
const path = require('path');
const { TOOL_DEFINITIONS, TOOL_PERMISSIONS, executeTool } = require('./tools');
const { logCost: logCostToFile } = require("./cost-trace-logger");
const capValidator = require('./capability-validator');
const { buildSystemPrompt } = require('./buildSystemPrompt');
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
function calculateCostUsd(usage, model) {
  if (!usage) return 0;
  const p = MODEL_PRICING[model] || MODEL_PRICING["claude-sonnet-4-6"];
  const inputCost = (usage.input_tokens || 0) * p.input;
  const outputCost = (usage.output_tokens || 0) * p.output;
  return inputCost + outputCost;
}
// CK-2233: Helper — every successful agent response MUST go through this
function finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, payload, stopReason, toolRounds) {
  const costUsd = calculateCostUsd(totalUsage, modelUsed || 'claude-sonnet-4-6');
  console.log(`[${agentId}] COST: ${totalUsage.input_tokens}in + ${totalUsage.output_tokens}out = ${costUsd.toFixed(6)} (${modelUsed})`);
  rateLimiter.recordTaskOutcome(agentId, { success: true, cost_usd: costUsd });
  writeCostTrace(agentId, totalUsage, modelUsed, costUsd, stopReason, toolRounds);
  // CK-PAPERCLIP: Append cost footer to response
  if (payload && typeof payload.text === "string" && costUsd > 0) {
    var _tk = (totalUsage.input_tokens || 0) + (totalUsage.output_tokens || 0);
    var _tl = _tk >= 1000 ? (_tk / 1000).toFixed(1) + "k" : String(_tk);
    payload.text += "\n\n" + String.fromCodePoint(0x1F4B0) + " $" + costUsd.toFixed(4) + " | " + _tl + " tokens | " + (modelUsed || "claude-sonnet-4-6");
  }
  // CK-COST-BLOCKS: Append cost context block when Block Kit blocks are present
  if (payload && payload.blocks && Array.isArray(payload.blocks) && costUsd > 0) {
    var _inTk = totalUsage.input_tokens || 0;
    var _outTk = totalUsage.output_tokens || 0;
    var _allTk = _inTk + _outTk;
    var _allTl = _allTk >= 1000 ? (_allTk / 1000).toFixed(1) + "k" : String(_allTk);
    payload.blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: '💰 $' + costUsd.toFixed(4) + ' | ' + _inTk.toLocaleString() + ' in / ' + _outTk.toLocaleString() + ' out | ' + (modelUsed || 'claude-sonnet-4-6') }]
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

// ── Notion write scope whitelist ──────────────────────────────────────────────
// Each agent may only write to its own Notion workspace page.
// Last updated: 2026-03-25 — added 25 sub-agents; dolphins → dolphinsintuition
const NOTION_WRITE_WHITELIST = {
  // ── Original 26 CEO agents ──────────────────────────────────────────────────
  "14thecube":      "32728547-eaa7-819b-b8ef-e733a65df2e9",
  "theargameclaw":  "32728547-eaa7-81a5-8d09-f187ff942b1a",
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
};

function validateNotionWrite(agentId, targetPageId) {
  const allowed = NOTION_WRITE_WHITELIST[agentId];
  if (!allowed || !targetPageId.includes(allowed.replace(/-/g, ""))) {
    throw new Error(`BLOCKED: ${agentId} attempted write to ${targetPageId}`);
  }
  return true;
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
  const files = ['AGENT_ONBOARDING.md','SOUL.md','IDENTITY.md','MEMORY.md','DOMAIN_KNOWLEDGE.md','SECURITY.md','NUCLEUS.md','AGENTS.md','DAILY_ROUTINE.md','SKILLS_AND_AGENTS.md','SESSION.md','soul.md'];
  let context = '';
  let loaded = [];
  for (const file of files) {
    const filePath = path.join(agentDir, file);
    if (fs.existsSync(filePath)) {
      if (file === 'soul.md' && loaded.includes('SOUL.md')) continue;
      let content = fs.readFileSync(filePath, 'utf8');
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
  if (now - parseInt(k) > 300000) delete pendingConfirmations[k];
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
  const result = await _proxyToBoxing('GET', `/jobs/${job_id}`, null);
  if (!result.ok) return res.status(502).json({ success: false, error: result.error });
  return res.status(result.status).json(result.body);
});

app.get('/internal/boxing/results/:analysis_id', async (req, res) => {
  const { analysis_id } = req.params;
  const result = await _proxyToBoxing('GET', `/results/${analysis_id}`, null);
  if (!result.ok) return res.status(502).json({ success: false, error: result.error });
  return res.status(result.status).json(result.body);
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

  const lower = (text || '').toLowerCase().trim();
  const { thread_ts, channel, correlation_id: corrId } = req.body;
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
    const enhancedSystemPrompt = systemPrompt + '\n\n' + capabilityString + '\n\n## Tool Usage\nYou have tools available: ' + TOOL_DEFINITIONS.map(t => t.name).join(', ') + '. When you need to list files, read file contents, search, or check system status, use shell_exec (allowed: ls, cat, pwd, find, grep, wc, head, tail, echo, ps, df, du). When you need to trigger a fleet-wide diagnostic or test run, propose using run_fleet_tool (requires confirmation, only runs approved scripts such as fleet-test-runner; only available if your CAPABILITIES show fleet_runner: YES). When creating a task use create_notion_task. When updating or adding notes to an existing task use update_notion_task with the task_id directly — do NOT search first. When marking a task done/complete use mark_task_complete with the task_id directly — do NOT search first. When the user asks you to search, create pages, append content, create a task, or look something up — call the appropriate tool immediately. For Slack messages use send_slack_message; to read channel history use read_slack_channel. Do not describe what you will do. Just do it.\n\n## Slack Link & URL Formatting — CRITICAL\nChris is often on mobile and cannot click broken links. Follow these rules for every message:\n1. NEVER wrap a URL in markdown bold or italic. Do NOT write **https://...** or *https://...*. The asterisks become part of the URL and break it.\n2. Whenever you include any URL (Notion, Google, image, form, etc.), use Slack link format: <url|display text>. Example: <https://www.notion.so/abc123|Lex Fridman Research Page>.\n3. Whenever you mention a Notion task by ID (e.g. PCT-503, HDC-056), format it as: <https://www.notion.so/search?q=PCT-503|PCT-503>.\n4. Never write a bare URL or bare task ID — always wrap in <url|text> format.\n5. When you create a Notion page and report it back, give the direct page URL only — no bold, no markdown around it.\n\n## Notion Page — Do NOT Duplicate\nIf Chris says a Notion page link is not working or cannot be found, NEVER create a new page. The page almost certainly exists — the link was just broken by formatting. Instead: (1) confirm the page still exists using your Notion tool, (2) resend the correct URL in proper <url|text> format, (3) also give the parent page URL so Chris can navigate there manually if needed. Only create a new page if you have confirmed via the Notion API that the original page was actually deleted.';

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

    // CK-MODEL-FLEET-001-P2: resolve model once per request
    const resolvedModel = resolveModel(agentId, text || '');

    _diagPhase = 'first_api_call';
    let response;
    try {
      response = await client.messages.create({
        model: resolvedModel,
        max_tokens: 4096,
        system: finalSystemPrompt || enhancedSystemPrompt,
        tools: TOOL_DEFINITIONS,
        tool_choice: searchForced ? { type: 'tool', name: 'web_search' } : { type: 'auto' },
        messages
      });
    } catch (apiErr) {
      _rlog('ROUTER_ERROR', `anthropic-api-call: ${apiErr.message} status=${apiErr.status || 'n/a'}`);
      throw apiErr;
    }

    console.log(`[${agentId}] stop_reason=${response.stop_reason} content_types=${response.content.map(b => b.type).join(',')}`);

    // CK-2233: Accumulate usage across all API calls
    const modelUsed = resolvedModel;
    let totalUsage = { input_tokens: 0, output_tokens: 0 };
    let toolRoundsCompleted = 0;
    if (response.usage) {
      totalUsage.input_tokens += response.usage.input_tokens || 0;
      totalUsage.output_tokens += response.usage.output_tokens || 0;
    }

    // ── Handle tool use ─────────────────────────────────────────────────────
    // Agentic tool loop — up to 200 rounds of tool use
    const MAX_TOOL_ROUNDS = 200;
    let loopMessages = [...messages];
    let currentResponse = response;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      if (currentResponse.stop_reason !== 'tool_use') break;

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
        try {
          result = await executeTool(toolUse.name, params, agentId);
        } catch (toolErr) {
          console.error(`[${agentId}] TOOL_EXEC_ERROR[${round+1}/${MAX_TOOL_ROUNDS}] ${toolUse.name}: ${toolErr.message}`);
          result = { success: false, error: toolErr.message, tool: toolUse.name };
        }
        console.log(`[${agentId}] TOOL_EXEC[${round+1}/${MAX_TOOL_ROUNDS}] ${toolUse.name}: success=${result.success} source=${result.source || 'n/a'} error=${result.error || 'none'}`);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content: JSON.stringify(result)
        });
      }

      loopMessages = [
        ...loopMessages,
        { role: 'assistant', content: currentResponse.content },
        { role: 'user', content: toolResults }
      ];

      _diagPhase = `tool_loop_api_round_${round+1}`;
      try {
        currentResponse = await client.messages.create({
          model: resolvedModel,
          max_tokens: 4096,
          system: systemPrompt,
          tools: TOOL_DEFINITIONS,
          messages: loopMessages
        });
      } catch (apiErr) {
        _rlog('ROUTER_ERROR', `anthropic-api-tool-loop round=${round+1}: ${apiErr.message} status=${apiErr.status || 'n/a'}`);
        throw apiErr;
      }

      if (currentResponse.usage) {
        totalUsage.input_tokens += currentResponse.usage.input_tokens || 0;
        totalUsage.output_tokens += currentResponse.usage.output_tokens || 0;
      }
      toolRoundsCompleted = round + 1;
      _diagToolRounds = toolRoundsCompleted;
      console.log(`[${agentId}] LOOP_ROUND ${round+1}: stop_reason=${currentResponse.stop_reason}`);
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
            model: resolvedModel,
            max_tokens: 4096,
            system: finalSystemPrompt || enhancedSystemPrompt,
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

      return finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, { text: replyText }, currentResponse.stop_reason, toolRoundsCompleted);
    }

    // If we exited the loop but still have tool_use, handle by exit reason
    if (currentResponse.stop_reason === 'tool_use') {
      const toolUses = currentResponse.content.filter(b => b.type === 'tool_use');
      const permission = TOOL_PERMISSIONS[toolUses[0].name];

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

        // Human-readable descriptions for known tools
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
          linkedin_post:          '🔴 PUBLISH A POST TO LINKEDIN — this is public and permanent',
        };
        const _toolLabel = _TOOL_LABELS[toolName] || toolName.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        const _agentDisplay = agentId.charAt(0).toUpperCase() + agentId.slice(1);

        // HKT timestamp
        const _now = new Date();
        const _dateHKT = _now.toLocaleString('en-GB', {
          timeZone: 'Asia/Hong_Kong',
          weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
          hour: '2-digit', minute: '2-digit', hour12: false
        }) + ' HKT';

        // "If approved, the agent will…" — use preview if available, otherwise derive from tool label
        const _approveEffect = preview
          ? preview.slice(0, 400)
          : 'Execute: ' + _toolLabel;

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
          {
            type: 'section',
            text: { type: 'mrkdwn', text: '*Parameters*\n```\n' + _paramsDisplay + '\n```' }
          },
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
        ];
        return finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, {
          text: '⚠️ ' + _agentDisplay + ' requires approval to run ' + toolName + ' — tap Approve or Deny.',
          blocks: _confirmBlocks
        });
      } else if (permission === 'auto') {
        // MAX_TOOL_ROUNDS exhausted — hit the round cap, not a permission block
        _rlog('ROUTER_MAX_ROUNDS', `tool=${toolUses[0].name} rounds=${toolRoundsCompleted}`);
        console.log(`[${agentId}] MAX_TOOL_ROUNDS: completed ${toolRoundsCompleted} rounds, still wanted ${toolUses[0].name}`);
        return finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, {
          text: `I completed ${toolRoundsCompleted} operations but hit the ${MAX_TOOL_ROUNDS}-round execution limit. The task may be partially done — check Notion for any tasks or pages created. Send another message to continue.`
        }, 'max_rounds', toolRoundsCompleted);
      } else {
        // Unknown or truly blocked permission — log and return error
        _rlog('ROUTER_EARLY_RETURN_NO_RESPONSE', `tool-permission-unhandled: tool=${toolUses[0].name} permission=${permission}`);
        return finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, {
          text: `This action (${toolUses[0].name}) is not permitted for this agent.`
        }, 'blocked_tool', toolRoundsCompleted);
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
    return finalizeSuccessResponse(res, agentId, totalUsage, modelUsed, { text: replyText || 'No response generated.' }, 'end_turn', 0);

  } catch (err) {
    _rlog('ROUTER_ERROR', `main-handler phase=${_diagPhase}: ${err.message}`);
    console.error(`[${agentId}] error:`, err.message, err.stack);
    rateLimiter.recordTaskOutcome(agentId, { success: false, cost_usd: (typeof totalUsage !== 'undefined') ? calculateCostUsd(totalUsage, 'claude-sonnet-4-6') : 0 });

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
