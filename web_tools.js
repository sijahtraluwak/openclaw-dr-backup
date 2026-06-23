/**
 * web_tools.js — Tavily + Firecrawl integration for OpenClaw agent-router
 * UPDATED: CK-770 — Per-agent key routing + credit management (2026-05-21)
 *
 * Strategy: Each agent has its own Tavily free-tier key (1,000 cr/mo).
 * Cransford has Project key ($30/mo, 4,000 cr/mo) — used as fallback.
 * Sub-agents inherit from their hub agent.
 * Credit lifecycle: NORMAL → WARNING → THROTTLE → LOCKOUT → FALLBACK → FLEET_EMERGENCY
 */

const https = require('https');
const fs = require('fs');
const credits = require('./tavily-credits');

// Force-load per-agent Tavily keys (bypasses dotenvx + PM2 cached env)
try { require('fs').readFileSync('/root/.env', 'utf8').split('\n').forEach(l => { const m = l.match(/^(TAVILY_[A-Z0-9_]*)=(.*)/); if (m) process.env[m[1]] = m[2]; }); } catch(e) {}
try { require('fs').readFileSync('/opt/openclaw.env', 'utf8').split('\n').forEach(l => { const m = l.match(/^(FIRECRAWL_[A-Z0-9_]*)=(.*)/); if (m) process.env[m[1]] = m[2].trim(); }); } catch(e) {}

// ─── PER-AGENT KEY MAP ────────────────────────────────────────────────────────
// Format: TAVILY_KEY_{AGENT_ID} env var, e.g. TAVILY_KEY_RUSUTSU
// Sub-agents resolve to their hub's key.

const HUB_MAP = {
  'fractalhomes-marketing': 'fractalhomes', 'fractalhomes-sales': 'fractalhomes',
  'fractalhomes-ops': 'fractalhomes', 'fractalhomes-finance': 'fractalhomes',
  'fractalhomes-legal': 'fractalhomes', 'fractalhomes-research': 'fractalhomes',
  'rusutsu-marketing': 'rusutsu', 'rusutsu-sales': 'rusutsu',
  'rusutsu-ops': 'rusutsu', 'rusutsu-finance': 'rusutsu',
  'rusutsu-legal': 'rusutsu', 'rusutsu-research': 'rusutsu',
  'rusutsu-bookings': 'rusutsu',
  'sunsetutila-marketing': 'sunsetutila', 'sunsetutila-sales': 'sunsetutila',
  'sunsetutila-ops': 'sunsetutila', 'sunsetutila-finance': 'sunsetutila',
  'sunsetutila-legal': 'sunsetutila', 'sunsetutila-research': 'sunsetutila',
  'sunsetutila-bookings': 'sunsetutila',
  'holodive-marketing': 'holodive', 'holodive-ops': 'holodive',
  'holodive-research': 'holodive', 'holodive-sales': 'holodive',
  'holodive-hardware': 'holodive',
  'dolphinsintuition-marketing': 'dolphinsintuition', 'dolphinsintuition-sales': 'dolphinsintuition',
  'dolphinsintuition-ops': 'dolphinsintuition', 'dolphinsintuition-finance': 'dolphinsintuition',
  'dolphinsintuition-legal': 'dolphinsintuition', 'dolphinsintuition-research': 'dolphinsintuition',
  'dolphinsintuition-science': 'dolphinsintuition',
};

function resolveHub(agentId) {
  return HUB_MAP[agentId] || agentId;
}

const DISABLED_KEY_VALUES = new Set(['DISABLED_FOR_CK513_TEST']);

function isValidKey(val) {
  return typeof val === 'string' && val.length > 10 && !DISABLED_KEY_VALUES.has(val);
}

function getTavilyKey(agentId) {
  const hub = resolveHub(agentId);

  // 1. Per-agent env var: TAVILY_KEY_RUSUTSU, TAVILY_KEY_CRANSFORD, etc.
  const perAgentVar = `TAVILY_KEY_${hub.toUpperCase()}`;
  const perAgentKey = process.env[perAgentVar];
  if (isValidKey(perAgentKey)) return { key: perAgentKey, source: perAgentVar, hub };

  // 2. Fallback: TAVILY_API_KEY (cransford Project key — $30/mo, 4000 cr/mo)
  const fallback = process.env.TAVILY_API_KEY;
  if (isValidKey(fallback)) {
    console.warn(`[web_tools] No per-agent key for ${hub} (${perAgentVar}), using cransford Project key`);
    return { key: fallback, source: 'TAVILY_API_KEY', hub };
  }

  console.error(`[web_tools] NO valid Tavily key for ${hub}`);
  return { key: null, source: null, hub };
}

// ─── FIRECRAWL (unchanged — still bucket-based) ──────────────────────────────

const FIRECRAWL_BUCKET_MAP = {
  'testingnt69': 'FIRECRAWL_KEY_TESTING', 'testingnt7': 'FIRECRAWL_KEY_TESTING',
  'myprivacytool': 'FIRECRAWL_KEY_SEARCH', 'nowtrax': 'FIRECRAWL_KEY_SEARCH', 'salestool': 'FIRECRAWL_KEY_SEARCH',
  'contrapreneurs': 'FIRECRAWL_KEY_RESEARCH', 'brainintuition': 'FIRECRAWL_KEY_RESEARCH',
  'dolphinsintuition-marketing': 'FIRECRAWL_KEY_RESEARCH',
  'dolphinsintuition-ops': 'FIRECRAWL_KEY_RESEARCH', 'dolphinsintuition-research': 'FIRECRAWL_KEY_RESEARCH',
  'dolphinsintuition-sales': 'FIRECRAWL_KEY_RESEARCH', 'dolphinsintuition-science': 'FIRECRAWL_KEY_RESEARCH',
  'fractalhomes': 'FIRECRAWL_KEY_PROPERTY', 'fractalhomes-marketing': 'FIRECRAWL_KEY_PROPERTY',
  'fractalhomes-ops': 'FIRECRAWL_KEY_PROPERTY', 'fractalhomes-research': 'FIRECRAWL_KEY_PROPERTY',
  'fractalhomes-sales': 'FIRECRAWL_KEY_PROPERTY', 'fractalhomes-legal': 'FIRECRAWL_KEY_PROPERTY',
  'rusutsu': 'FIRECRAWL_KEY_PROPERTY', 'rusutsu-marketing': 'FIRECRAWL_KEY_PROPERTY',
  'rusutsu-ops': 'FIRECRAWL_KEY_PROPERTY', 'rusutsu-research': 'FIRECRAWL_KEY_PROPERTY',
  'rusutsu-sales': 'FIRECRAWL_KEY_PROPERTY', 'rusutsu-bookings': 'FIRECRAWL_KEY_PROPERTY',
  'sunsetutila': 'FIRECRAWL_KEY_PROPERTY', 'sunsetutila-bookings': 'FIRECRAWL_KEY_PROPERTY',
  'sunsetutila-marketing': 'FIRECRAWL_KEY_PROPERTY', 'sunsetutila-ops': 'FIRECRAWL_KEY_PROPERTY',
  'sunsetutila-research': 'FIRECRAWL_KEY_PROPERTY', 'sunsetutila-sales': 'FIRECRAWL_KEY_PROPERTY',
  'holodive': 'FIRECRAWL_KEY_CORE', 'holodive-marketing': 'FIRECRAWL_KEY_CORE',
  'holodive-ops': 'FIRECRAWL_KEY_CORE', 'holodive-research': 'FIRECRAWL_KEY_CORE',
  'holodive-sales': 'FIRECRAWL_KEY_CORE', 'holodive-hardware': 'FIRECRAWL_KEY_CORE',
  'lifescan': 'FIRECRAWL_KEY_CORE',
  // holodive sub-agents (numbered variants - inherit CORE from hub)
  'holodive-analytics-132': 'FIRECRAWL_KEY_CORE', 'holodive-finance-130': 'FIRECRAWL_KEY_CORE',
  'holodive-legal-129': 'FIRECRAWL_KEY_CORE', 'holodive-marketing-126': 'FIRECRAWL_KEY_CORE',
  'holodive-ops-125': 'FIRECRAWL_KEY_CORE', 'holodive-research-128': 'FIRECRAWL_KEY_CORE',
  'holodive-sales-127': 'FIRECRAWL_KEY_CORE', 'holodive-support-131': 'FIRECRAWL_KEY_CORE',
  // fractalhomes sub-agents (numbered variants - inherit PROPERTY from hub)
  'fractalhomes-analytics-068': 'FIRECRAWL_KEY_PROPERTY', 'fractalhomes-finance-066': 'FIRECRAWL_KEY_PROPERTY',
  'fractalhomes-legal-065': 'FIRECRAWL_KEY_PROPERTY', 'fractalhomes-marketing-062': 'FIRECRAWL_KEY_PROPERTY',
  'fractalhomes-ops-061': 'FIRECRAWL_KEY_PROPERTY', 'fractalhomes-research-064': 'FIRECRAWL_KEY_PROPERTY',
  'fractalhomes-sales-063': 'FIRECRAWL_KEY_PROPERTY', 'fractalhomes-support-067': 'FIRECRAWL_KEY_PROPERTY',
  // rusutsu sub-agents (numbered variants)
  'rusutsu-marketing-150': 'FIRECRAWL_KEY_PROPERTY', 'rusutsu-ops-149': 'FIRECRAWL_KEY_PROPERTY',
  'rusutsu-research-152': 'FIRECRAWL_KEY_PROPERTY', 'rusutsu-sales-151': 'FIRECRAWL_KEY_PROPERTY',
  // sunsetutila sub-agents (numbered variants)
  'sunsetutila-analytics-148': 'FIRECRAWL_KEY_PROPERTY', 'sunsetutila-finance-146': 'FIRECRAWL_KEY_PROPERTY',
  'sunsetutila-legal-145': 'FIRECRAWL_KEY_PROPERTY', 'sunsetutila-marketing-142': 'FIRECRAWL_KEY_PROPERTY',
  'sunsetutila-ops-141': 'FIRECRAWL_KEY_PROPERTY', 'sunsetutila-research-144': 'FIRECRAWL_KEY_PROPERTY',
  'sunsetutila-sales-143': 'FIRECRAWL_KEY_PROPERTY', 'sunsetutila-support-147': 'FIRECRAWL_KEY_PROPERTY',
  // myprivacytool sub-agents (inherit SEARCH from hub)
  'myprivacytool-analytics-100': 'FIRECRAWL_KEY_SEARCH', 'myprivacytool-finance-098': 'FIRECRAWL_KEY_SEARCH',
  'myprivacytool-legal-097': 'FIRECRAWL_KEY_SEARCH', 'myprivacytool-marketing-094': 'FIRECRAWL_KEY_SEARCH',
  'myprivacytool-ops-093': 'FIRECRAWL_KEY_SEARCH', 'myprivacytool-research-096': 'FIRECRAWL_KEY_SEARCH',
  'myprivacytool-sales-095': 'FIRECRAWL_KEY_SEARCH', 'myprivacytool-support-099': 'FIRECRAWL_KEY_SEARCH',
  // nowtrax sub-agents (inherit SEARCH from hub)
  'nowtrax-analytics-124': 'FIRECRAWL_KEY_SEARCH', 'nowtrax-finance-122': 'FIRECRAWL_KEY_SEARCH',
  'nowtrax-legal-121': 'FIRECRAWL_KEY_SEARCH', 'nowtrax-marketing-118': 'FIRECRAWL_KEY_SEARCH',
  'nowtrax-ops-117': 'FIRECRAWL_KEY_SEARCH', 'nowtrax-research-120': 'FIRECRAWL_KEY_SEARCH',
  'nowtrax-sales-119': 'FIRECRAWL_KEY_SEARCH', 'nowtrax-support-123': 'FIRECRAWL_KEY_SEARCH',
  // salestool sub-agents (inherit SEARCH from hub)
  'salestool-analytics-116': 'FIRECRAWL_KEY_SEARCH', 'salestool-finance-114': 'FIRECRAWL_KEY_SEARCH',
  'salestool-legal-113': 'FIRECRAWL_KEY_SEARCH', 'salestool-marketing-110': 'FIRECRAWL_KEY_SEARCH',
  'salestool-ops-109': 'FIRECRAWL_KEY_SEARCH', 'salestool-research-112': 'FIRECRAWL_KEY_SEARCH',
  'salestool-sales-111': 'FIRECRAWL_KEY_SEARCH', 'salestool-support-115': 'FIRECRAWL_KEY_SEARCH',
  // locateamate sub-agents (search/location service)
  'locateamate-analytics-084': 'FIRECRAWL_KEY_SEARCH', 'locateamate-finance-082': 'FIRECRAWL_KEY_SEARCH',
  'locateamate-legal-081': 'FIRECRAWL_KEY_SEARCH', 'locateamate-marketing-078': 'FIRECRAWL_KEY_SEARCH',
  'locateamate-ops-077': 'FIRECRAWL_KEY_SEARCH', 'locateamate-research-080': 'FIRECRAWL_KEY_SEARCH',
  'locateamate-sales-079': 'FIRECRAWL_KEY_SEARCH', 'locateamate-support-083': 'FIRECRAWL_KEY_SEARCH',
  // brainintuition sub-agents (inherit RESEARCH from hub)
  'brainintuition-analytics-092': 'FIRECRAWL_KEY_RESEARCH', 'brainintuition-finance-090': 'FIRECRAWL_KEY_RESEARCH',
  'brainintuition-legal-089': 'FIRECRAWL_KEY_RESEARCH', 'brainintuition-marketing-086': 'FIRECRAWL_KEY_RESEARCH',
  'brainintuition-ops-085': 'FIRECRAWL_KEY_RESEARCH', 'brainintuition-research-088': 'FIRECRAWL_KEY_RESEARCH',
  'brainintuition-sales-087': 'FIRECRAWL_KEY_RESEARCH', 'brainintuition-support-091': 'FIRECRAWL_KEY_RESEARCH',
  // dolphinsintuition hub (sub-agents already mapped above)
  'dolphinsintuition': 'FIRECRAWL_KEY_RESEARCH',
  // dolphins cluster (research-oriented)
  'dolphins': 'FIRECRAWL_KEY_RESEARCH',
  'dolphins-analytics-140': 'FIRECRAWL_KEY_RESEARCH', 'dolphins-finance-138': 'FIRECRAWL_KEY_RESEARCH',
  'dolphins-legal-137': 'FIRECRAWL_KEY_RESEARCH', 'dolphins-marketing-134': 'FIRECRAWL_KEY_RESEARCH',
  'dolphins-ops-133': 'FIRECRAWL_KEY_RESEARCH', 'dolphins-research-136': 'FIRECRAWL_KEY_RESEARCH',
  'dolphins-sales-135': 'FIRECRAWL_KEY_RESEARCH', 'dolphins-support-139': 'FIRECRAWL_KEY_RESEARCH',
  // sijahtra cluster (business intelligence)
  'sijahtra': 'FIRECRAWL_KEY_RESEARCH',
  'sijahtra-analytics-060': 'FIRECRAWL_KEY_RESEARCH', 'sijahtra-finance-058': 'FIRECRAWL_KEY_RESEARCH',
  'sijahtra-legal-057': 'FIRECRAWL_KEY_RESEARCH', 'sijahtra-marketing-054': 'FIRECRAWL_KEY_RESEARCH',
  'sijahtra-ops-053': 'FIRECRAWL_KEY_RESEARCH', 'sijahtra-research-056': 'FIRECRAWL_KEY_RESEARCH',
  'sijahtra-sales-055': 'FIRECRAWL_KEY_RESEARCH', 'sijahtra-support-059': 'FIRECRAWL_KEY_RESEARCH',
  // theargame cluster (AR/gaming)
  'theargame': 'FIRECRAWL_KEY_CORE', 'theargameclaw': 'FIRECRAWL_KEY_CORE',
  'theargame-analytics-108': 'FIRECRAWL_KEY_CORE', 'theargame-finance-106': 'FIRECRAWL_KEY_CORE',
  'theargame-legal-105': 'FIRECRAWL_KEY_CORE', 'theargame-marketing-102': 'FIRECRAWL_KEY_CORE',
  'theargame-ops-101': 'FIRECRAWL_KEY_CORE', 'theargame-research-104': 'FIRECRAWL_KEY_CORE',
  'theargame-sales-103': 'FIRECRAWL_KEY_CORE', 'theargame-support-107': 'FIRECRAWL_KEY_CORE',
  // infrawatch sub-agents (infrastructure monitoring)
  'infrawatch-analytics-076': 'FIRECRAWL_KEY_CORE', 'infrawatch-finance-074': 'FIRECRAWL_KEY_CORE',
  'infrawatch-legal-073': 'FIRECRAWL_KEY_CORE', 'infrawatch-marketing-070': 'FIRECRAWL_KEY_CORE',
  'infrawatch-ops-069': 'FIRECRAWL_KEY_CORE', 'infrawatch-research-072': 'FIRECRAWL_KEY_CORE',
  'infrawatch-sales-071': 'FIRECRAWL_KEY_CORE', 'infrawatch-support-075': 'FIRECRAWL_KEY_CORE',
  // standalone agents
  'golftoolclaw': 'FIRECRAWL_KEY_CORE', 'legaltoolclaw': 'FIRECRAWL_KEY_CORE',
  'lovecats': 'FIRECRAWL_KEY_CORE', 'lovecatsclaw': 'FIRECRAWL_KEY_CORE',
  '12eblock5': 'FIRECRAWL_KEY_CORE', '14thecube': 'FIRECRAWL_KEY_CORE',
  'ballsandbikes': 'FIRECRAWL_KEY_CORE', 'boxingtool': 'FIRECRAWL_KEY_CORE',
  'cransford': 'FIRECRAWL_KEY_CORE', 'elobabe': 'FIRECRAWL_KEY_CORE',
  'hotmail': 'FIRECRAWL_KEY_CORE', 'livingart': 'FIRECRAWL_KEY_CORE',
  'work4mesoon': 'FIRECRAWL_KEY_CORE', 'yahoo': 'FIRECRAWL_KEY_CORE', 'ybike': 'FIRECRAWL_KEY_CORE',
};

function getFirecrawlKey(agentId) {
  const envVar = FIRECRAWL_BUCKET_MAP[agentId] || 'FIRECRAWL_KEY_CORE';
  const key = process.env[envVar];
  if (isValidKey(key)) return key;
  const fallbacks = ['FIRECRAWL_KEY_CORE', 'FIRECRAWL_API_KEY', 'FIRECRAWL_KEY_SEARCH', 'FIRECRAWL_KEY_RESEARCH', 'FIRECRAWL_KEY_TESTING', 'FIRECRAWL_KEY_PROPERTY'];
  for (const fb of fallbacks) {
    if (fb === envVar) continue;
    const val = process.env[fb];
    if (isValidKey(val)) {
      console.warn(`[web_tools] ${envVar} invalid for ${agentId}, using ${fb}`);
      return val;
    }
  }
  console.error(`[web_tools] NO valid Firecrawl key for ${agentId}`);
  return null;
}

// ─── LOGGING ──────────────────────────────────────────────────────────────────

function logWebUsage(agentId, source, tool, query, creditCost) {
  try {
    const logLine = `${new Date().toISOString()}|${agentId}|${source}|${tool}|${creditCost}cr|${(query || '').slice(0, 80)}\n`;
    fs.appendFileSync('/var/log/openclaw-web-usage.log', logLine);
  } catch (e) {
    console.warn(`[web_tools] Failed to log usage: ${e.message}`);
  }
}

// ─── HTTP HELPERS ─────────────────────────────────────────────────────────────

function post(hostname, path, apiKey, body, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = https.request({
      hostname, path, method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'Content-Length': Buffer.byteLength(data),
      },
    }, (res) => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw);
          // CK-2600: Surface HTTP error status instead of silently returning empty results
          if (res.statusCode >= 400) {
            const errMsg = parsed?.detail?.error || parsed?.error || parsed?.message || `HTTP ${res.statusCode}`;
            resolve({ error: errMsg, _httpStatus: res.statusCode });
          } else {
            resolve(parsed);
          }
        }
        catch (e) { reject(new Error(`JSON parse error (HTTP ${res.statusCode}): ${raw.slice(0, 200)}`)); }
    });
      });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error(`Request timed out after ${timeoutMs}ms`)); });
    req.write(data);
    req.end();
  });
}

async function withRetry(fn, attempts = 2, backoffMs = 2000, label = 'web_tools') {
  for (let i = 1; i <= attempts; i++) {
    try { return await fn(); }
    catch (err) {
      if (i === attempts) throw err;
      console.warn(`[${label}] attempt ${i} failed: ${err.message} — retrying in ${backoffMs}ms...`);
      await new Promise(r => setTimeout(r, backoffMs));
    }
  }
}

// ─── TAVILY SEARCH (with credit management) ──────────────────────────────────

async function tavilySearch(query, opts = {}, agentId = 'unknown') {
  // Check monthly resets
  credits.checkAndResetCycles();

  const hub = resolveHub(agentId);

  // Pre-flight: can this agent search?
  const check = credits.canSearch(hub);
  if (!check.allowed) {
    console.warn(`[web_tools] BLOCKED ${hub}: ${check.reason}`);
    return `⛔ Web search unavailable for ${agentId}: ${check.reason}. Credits reset at the start of next billing cycle.`;
  }

  // Determine which key to use
  let keyInfo;
  if (check.use_fallback_key) {
    const fallback = process.env.TAVILY_API_KEY;
    keyInfo = { key: fallback, source: 'TAVILY_API_KEY (fallback)', hub };
  } else {
    keyInfo = getTavilyKey(agentId);
  }

  if (!keyInfo.key) return '❌ No Tavily key available for agent: ' + agentId;

  const searchDepth = opts.searchDepth || 'basic';
  const creditCost = searchDepth === 'advanced' ? 2 : 1;

  const body = {
    query,
    max_results: opts.maxResults || 5,
    search_depth: searchDepth,
    include_answer: true,
    include_raw_content: false,
    ...(opts.includeDomains?.length && { include_domains: opts.includeDomains }),
    ...(opts.excludeDomains?.length && { exclude_domains: opts.excludeDomains }),
  };

  try {
    const result = await withRetry(
      () => post('api.tavily.com', '/search', keyInfo.key, body, 15000),
      2, 2000, 'tavilySearch'
    );

    if (result.error) return `❌ Tavily error: ${result.error}`;

    // Record credit usage
    const usage = credits.recordUsage(hub, creditCost);
    logWebUsage(agentId, keyInfo.source, 'tavily_search', query, creditCost);

    // Check alerts (async, don't block)
    credits.checkAlerts(hub, usage).catch(e => console.error('[web_tools] Alert error:', e.message));

    const lines = [];

    // Credit status note for throttled agents
    if (check.mode === 'THROTTLE' || check.mode === 'WARNING') {
      lines.push(`> ⚠️ Credit status: ${usage.pct}% used (${usage.credits_used}/${usage.credits_total})\n`);
    }
    if (check.mode === 'LOCKOUT_FALLBACK') {
      lines.push(`> 🔴 Using shared fallback key — agent key exhausted\n`);
    }

    if (result.answer) {
      lines.push(`**Answer:** ${result.answer}\n`);
    }

    if (result.results?.length) {
      lines.push('**Sources:**');
      result.results.slice(0, opts.maxResults || 5).forEach((r, i) => {
        lines.push(`${i + 1}. **${r.title}**`);
        lines.push(`   ${r.url}`);
        if (r.content) lines.push(`   ${r.content.slice(0, 300)}...`);
      });
    }


    // Always append credit usage summary so agents can self-report
    const _remaining = (usage.credits_total || 1000) - (usage.credits_used || 0);
    const _cs = credits.loadCreditState()[hub] || {};
    const _cycleStart = _cs.cycle_start ? new Date(_cs.cycle_start) : new Date();
    const _nextReset = new Date(_cycleStart); _nextReset.setMonth(_nextReset.getMonth() + 1);
    const _resetDate = _nextReset.toISOString().slice(0, 10);
    lines.push('');
    lines.push('---');
    lines.push(`📊 **Credit Report:** ${creditCost} credit${creditCost > 1 ? 's' : ''} used | ${usage.credits_used || 0}/${usage.credits_total || 1000} used this cycle | ${_remaining} remaining | Resets ${_resetDate} | Mode: ${usage.mode || 'NORMAL'}`);
    return lines.join('\n') || 'No results found.';
  } catch (err) {
    return `❌ Tavily search failed: ${err.message}`;
  }
}

// ─── FIRECRAWL (unchanged) ────────────────────────────────────────────────────

async function firecrawlScrape(url, opts = {}, agentId = 'unknown') {
  const apiKey = getFirecrawlKey(agentId);
  if (!apiKey) return '❌ No Firecrawl key available for agent: ' + agentId;
  const body = { url, formats: opts.formats || ['markdown'], timeout: opts.timeout || 15000 };
  try {
    const result = await withRetry(() => post('api.firecrawl.dev', '/v1/scrape', apiKey, body, 15000), 2, 2000, 'firecrawlScrape');
    if (!result.success) return `❌ Firecrawl scrape failed: ${result.error || 'Unknown error'}`;
    const bucket = FIRECRAWL_BUCKET_MAP[agentId] || 'FIRECRAWL_KEY_CORE';
    logWebUsage(agentId, bucket, 'firecrawl_scrape', url, 1);
    const data = result.data;
    const title = data?.metadata?.title || url;
    const md = data?.markdown || '';
    if (!md) return `No readable content found at ${url}`;
    const trimmed = md.length > 3000 ? md.slice(0, 3000) + '\n\n[...content truncated]' : md;
    return `**${title}**\n*Source: ${url}*\n\n${trimmed}`;
  } catch (err) { return `❌ Firecrawl scrape failed: ${err.message}`; }
}

async function firecrawlSearch(query, opts = {}, agentId = 'unknown') {
  const apiKey = getFirecrawlKey(agentId);
  if (!apiKey) return '❌ No Firecrawl key available for agent: ' + agentId;
  const body = { query, limit: opts.limit || 3, scrapeOptions: { formats: ['markdown'] } };
  try {
    const result = await withRetry(() => post('api.firecrawl.dev', '/v1/search', apiKey, body, 15000), 2, 2000, 'firecrawlSearch');
    if (!result.success) return `❌ Firecrawl search failed: ${result.error || 'Unknown error'}`;
    if (!result.data?.length) return 'No results found.';
    const bucket = FIRECRAWL_BUCKET_MAP[agentId] || 'FIRECRAWL_KEY_CORE';
    logWebUsage(agentId, bucket, 'firecrawl_search', query, 1);
    const lines = [];
    result.data.slice(0, opts.limit || 3).forEach((r, i) => {
      lines.push(`\n**${i + 1}. ${r.metadata?.title || r.url}**`);
      lines.push(`*${r.url}*`);
      const content = r.markdown || r.description || '';
      if (content) lines.push(content.slice(0, 500) + (content.length > 500 ? '...' : ''));
    });
    return lines.join('\n') || 'No results found.';
  } catch (err) { return `❌ Firecrawl search failed: ${err.message}`; }
}

module.exports = { tavilySearch, firecrawlScrape, firecrawlSearch, getTavilyKey, getFirecrawlKey, credits };
