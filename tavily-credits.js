/**
 * tavily-credits.js — Per-agent Tavily credit tracking & lifecycle management
 * CK-770: Per-agent free tier + cransford Project key fallback
 *
 * Features:
 *   - Per-agent credit tracking (file-backed)
 *   - Slack alerts via bot token + chat.postMessage (per-agent + fleet channel)
 *   - Notion sync: writes Credits Used / Credit % / Credit Mode to Tavily Per-Agent Keys DB
 *   - End-of-month burn: flags underutilized agents, generates research task suggestions
 *
 * Modes:
 *   NORMAL    (<80%)  — search freely
 *   WARNING   (80-90%) — Slack alert to agent channel, continue
 *   THROTTLE  (90-98%) — alert agent + #all-krispyking-projects, block non-essential
 *   LOCKOUT   (98-100%) — blocked, fallback to cransford Project key
 *   FLEET_EMERGENCY — cransford fallback > 90%, hard stop all fallback searches
 */

const fs = require('fs');
const https = require('https');

// ─── CONFIGURATION ────────────────────────────────────────────────────────────

const CREDITS_FILE = '/var/log/openclaw-tavily-credits.json';
const USAGE_LOG = '/var/log/openclaw-web-usage.log';

const CRANSFORD_AGENT_ID = 'cransford';
const CRANSFORD_CREDITS = 4000;
const FREE_TIER_CREDITS = 1000;

const THRESHOLDS = {
  WARNING: 0.80,
  THROTTLE: 0.90,
  LOCKOUT: 0.98,
  FALLBACK_EMERGENCY: 0.90,
};

const FALLBACK_AGENTS = new Set([
  'contrapreneurs', 'hotmail', 'holodive', 'livingart', 'locateamate',
  'holodive-marketing', 'holodive-ops', 'holodive-research', 'holodive-sales', 'holodive-hardware',
]);

// Slack config
const FLEET_CHANNEL_ID = 'C0AGWH5PRFE'; // #all-krispyking-projects
const ALERTS_CHANNEL_ID = 'C0AP3KPBWEB'; // #openclaw-errors

// Notion config — Tavily Per-Agent Keys database
const NOTION_DATA_SOURCE_ID = '76d9f862-8d7a-4d5e-8be3-21c632014ad3';
// Agent name → Notion page ID mapping (from the Per-Agent Keys DB)
const NOTION_PAGE_MAP = {
  'dolphinsintuition': '36728547-eaa7-8102-a979-c3278d5dc866',
  'locateamate': '36728547-eaa7-81a0-9932-d2992428ee21',
  'elobabe': '36728547-eaa7-81bd-b888-eea7e80bb0ce',
  '12eblock5': '36728547-eaa7-81d0-aed9-e9c2a03610a6',
  'sunsetutila': '36728547-eaa7-81be-8890-d1bd5116cabf',
  'lovecats': '36728547-eaa7-810d-afff-fcd99b16a3a5',
  'myprivacytool': '36728547-eaa7-81e4-b170-ebc1909d889c',
  'brainintuition': '36728547-eaa7-81b0-bd03-c1c31c32317b',
  'contrapreneurs': '36728547-eaa7-8187-b427-d562af05b0bd',
  'ballsandbikes': '36728547-eaa7-819a-94c7-fb6341323f61',
  'livingart': '36728547-eaa7-81ec-ab6d-f89bbfde6a41',
  'salestool': '36728547-eaa7-815e-8c99-e170f1cf04db',
  'testingnt69': '36728547-eaa7-81f9-9cfe-ecd5e0be8a3b',
  'fractalhomes': '36728547-eaa7-8139-aaf1-e3577540d7f9',
  'hotmail': '36728547-eaa7-812f-9ae1-c15f18d3ac37',
  'testingnt7': '36728547-eaa7-81cb-ae62-f1788d911709',
  'sijahtra': '36728547-eaa7-8181-8033-f9927d0e534a',
  'lifescan': '36728547-eaa7-818f-ae02-e524974322a6',
  'work4mesoon': '36728547-eaa7-81f7-ab46-c9d3405b5b99',
  'cransford': '36728547-eaa7-816d-be51-c509854c0159',
  '14thecube': '36728547-eaa7-815c-9592-d9c296b933f7',
  'boxingtool': '36728547-eaa7-819b-8043-e8289c83f396',
  'nowtrax': '36728547-eaa7-8123-9d9e-dd545d3324e6',
  'holodive': '36728547-eaa7-810c-97da-fafbec21bb41',
  'rusutsu': '36728547-eaa7-8197-ba76-eee78654da1a',
};

// ─── CREDIT STATE ─────────────────────────────────────────────────────────────

let creditState = {};

function loadCreditState() {
  try {
    if (fs.existsSync(CREDITS_FILE)) {
      creditState = JSON.parse(fs.readFileSync(CREDITS_FILE, 'utf8'));
    }
  } catch (e) {
    console.error('[tavily-credits] Failed to load state:', e.message);
    creditState = {};
  }
  return creditState;
}

function saveCreditState() {
  try {
    fs.writeFileSync(CREDITS_FILE, JSON.stringify(creditState, null, 2));
  } catch (e) {
    console.error('[tavily-credits] Failed to save state:', e.message);
  }
}

function getAgentState(agentId) {
  if (!creditState[agentId]) {
    const isFallback = FALLBACK_AGENTS.has(agentId);
    creditState[agentId] = {
      credits_total: isFallback ? 0 : (agentId === CRANSFORD_AGENT_ID ? CRANSFORD_CREDITS : FREE_TIER_CREDITS),
      credits_used: 0,
      cycle_start: new Date().toISOString().slice(0, 10),
      uses_fallback: isFallback,
      alerts_sent: { warning: false, throttle: false, lockout: false },
    };
  }
  return creditState[agentId];
}

// ─── CREDIT TRACKING ──────────────────────────────────────────────────────────

function recordUsage(agentId, credits = 1) {
  loadCreditState();
  const state = getAgentState(agentId);

  if (state.uses_fallback) {
    const cransfordState = getAgentState(CRANSFORD_AGENT_ID);
    cransfordState.credits_used += credits;
    state.credits_used += credits;
    saveCreditState();
    syncToNotion(agentId).catch(() => {});
    syncToNotion(CRANSFORD_AGENT_ID).catch(() => {});
    return {
      allowed: true,
      mode: 'FALLBACK',
      credits_used: cransfordState.credits_used,
      credits_total: cransfordState.credits_total,
      fallback_used: true,
      agent_credits_used: state.credits_used,
    };
  }

  state.credits_used += credits;
  saveCreditState();

  const pct = state.credits_used / state.credits_total;
  let mode = 'NORMAL';
  if (pct >= THRESHOLDS.LOCKOUT) mode = 'LOCKOUT';
  else if (pct >= THRESHOLDS.THROTTLE) mode = 'THROTTLE';
  else if (pct >= THRESHOLDS.WARNING) mode = 'WARNING';

  syncToNotion(agentId).catch(() => {});

  return {
    allowed: mode !== 'LOCKOUT',
    mode,
    credits_used: state.credits_used,
    credits_total: state.credits_total,
    pct: Math.round(pct * 100),
    fallback_used: false,
  };
}

function canSearch(agentId) {
  loadCreditState();
  const state = getAgentState(agentId);

  if (state.uses_fallback) {
    const cState = getAgentState(CRANSFORD_AGENT_ID);
    const cPct = cState.credits_used / cState.credits_total;
    if (cPct >= THRESHOLDS.FALLBACK_EMERGENCY) {
      return { allowed: false, mode: 'FLEET_EMERGENCY', reason: `Cransford fallback at ${Math.round(cPct * 100)}% — hard stop`, use_fallback_key: false };
    }
    return { allowed: true, mode: 'FALLBACK', reason: 'Using cransford Project key', use_fallback_key: true };
  }

  const pct = state.credits_total > 0 ? state.credits_used / state.credits_total : 0;

  if (pct >= THRESHOLDS.LOCKOUT) {
    const cState = getAgentState(CRANSFORD_AGENT_ID);
    const cPct = cState.credits_used / cState.credits_total;
    if (cPct >= THRESHOLDS.FALLBACK_EMERGENCY) {
      return { allowed: false, mode: 'FLEET_EMERGENCY', reason: 'All keys exhausted', use_fallback_key: false };
    }
    return { allowed: true, mode: 'LOCKOUT_FALLBACK', reason: `Agent at ${Math.round(pct * 100)}% — falling back to cransford key`, use_fallback_key: true };
  }

  if (pct >= THRESHOLDS.THROTTLE) {
    return { allowed: true, mode: 'THROTTLE', reason: `At ${Math.round(pct * 100)}% credits — non-essential searches blocked`, use_fallback_key: false };
  }

  if (pct >= THRESHOLDS.WARNING) {
    return { allowed: true, mode: 'WARNING', reason: `At ${Math.round(pct * 100)}% credits`, use_fallback_key: false };
  }

  return { allowed: true, mode: 'NORMAL', reason: null, use_fallback_key: false };
}

// ─── SLACK ALERTS ─────────────────────────────────────────────────────────────

function postSlackMessage(channelId, text, botToken) {
  const token = botToken || process.env.SLACK_CRANSFORD_BOT_TOKEN;
  if (!token) {
    console.log(`[tavily-credits] ALERT (no token): ${text}`);
    return Promise.resolve(null);
  }
  const body = JSON.stringify({ channel: channelId, text, unfurl_links: false });
  return new Promise((resolve) => {
    const req = https.request({
      hostname: 'slack.com', path: '/api/chat.postMessage', method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        try { const j = JSON.parse(d); if (!j.ok) console.error('[tavily-credits] Slack error:', j.error); }
        catch {}
        resolve(d);
      });
    });
    req.on('error', e => { console.error('[tavily-credits] Slack failed:', e.message); resolve(null); });
    req.write(body); req.end();
  });
}

function getAgentChannelName(agentId) {
  const CHANNEL_NAME_MAP = {
    '14thecube': 'proj-thecube14',
  };
  return CHANNEL_NAME_MAP[agentId] || `proj-${agentId}`;
}

// Map agentId -> env var key suffix for bot token lookup
function getAgentEnvKey(agentId) {
  const ENV_KEY_MAP = {
    '14thecube': 'THECUBE14',
    'dolphinsintuition': 'DOLPHINSINTUITION',
  };
  return ENV_KEY_MAP[agentId] || agentId.toUpperCase();
}

function getAgentBotToken(agentId) {
  const envKey = getAgentEnvKey(agentId);
  return process.env[`SLACK_${envKey}_BOT_TOKEN`] || null;
}

// Resolve channel name → ID via Slack API (cached)
const channelIdCache = {};
async function resolveChannelId(channelName) {
  if (channelIdCache[channelName]) return channelIdCache[channelName];
  const token = process.env.SLACK_CRANSFORD_BOT_TOKEN;
  if (!token) return null;
  return new Promise((resolve) => {
    const req = https.request({
      hostname: 'slack.com',
      path: `/api/conversations.list?types=public_channel&limit=200`,
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + token }
    }, (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const j = JSON.parse(d);
          if (j.ok && j.channels) {
            for (const ch of j.channels) {
              channelIdCache[ch.name] = ch.id;
            }
          }
        } catch {}
        resolve(channelIdCache[channelName] || null);
      });
    });
    req.on('error', () => resolve(null));
    req.end();
  });
}

async function alertAgentChannel(agentId, text) {
  const channelName = getAgentChannelName(agentId);
  const channelId = await resolveChannelId(channelName);
  if (channelId) {
    const agentToken = getAgentBotToken(agentId);
    if (agentToken) {
      await postSlackMessage(channelId, text, agentToken);
    } else {
      // No bot token for this agent — post from cransford but note the source
      console.log(`[tavily-credits] No bot token for ${agentId}, posting from cransford`);
      await postSlackMessage(channelId, text);
    }
  } else {
    console.log(`[tavily-credits] No channel found for ${channelName}, fleet-only alert`);
  }
}

async function checkAlerts(agentId, searchResult) {
  const state = getAgentState(agentId);
  const { mode, pct } = searchResult;

  if (mode === 'WARNING' && !state.alerts_sent.warning) {
    state.alerts_sent.warning = true;
    saveCreditState();
    const msg = `:warning: *Tavily Credit Warning* — \`${agentId}\` at ${pct}% (${state.credits_used}/${state.credits_total} credits used this cycle)`;
    console.log(`[tavily-credits] ${msg}`);
    await alertAgentChannel(agentId, msg);
  }

  if ((mode === 'THROTTLE' || mode === 'LOCKOUT_FALLBACK') && !state.alerts_sent.throttle) {
    state.alerts_sent.throttle = true;
    saveCreditState();
    const msg = `:large_orange_circle: *Tavily Credit Throttle* — \`${agentId}\` at ${pct}% (${state.credits_used}/${state.credits_total}). Non-essential searches blocked.`;
    console.log(`[tavily-credits] ${msg}`);
    await alertAgentChannel(agentId, msg);
    await postSlackMessage(FLEET_CHANNEL_ID, msg);
  }

  if (mode === 'LOCKOUT_FALLBACK' && !state.alerts_sent.lockout) {
    state.alerts_sent.lockout = true;
    saveCreditState();
    const msg = `:red_circle: *Tavily Credit Lockout* — \`${agentId}\` at ${pct}%. Falling back to cransford Project key.`;
    console.log(`[tavily-credits] ${msg}`);
    await alertAgentChannel(agentId, msg);
    await postSlackMessage(FLEET_CHANNEL_ID, msg);
  }

  if (mode === 'FLEET_EMERGENCY') {
    const msg = `:rotating_light: *FLEET EMERGENCY* — Cransford fallback key at 90%+. ALL fallback searches halted fleet-wide.`;
    console.log(`[tavily-credits] ${msg}`);
    await postSlackMessage(FLEET_CHANNEL_ID, msg);
    await postSlackMessage(ALERTS_CHANNEL_ID, msg);
  }
}

// ─── NOTION SYNC ──────────────────────────────────────────────────────────────

let notionSyncQueue = new Set();
let notionSyncTimer = null;

async function syncToNotion(agentId) {
  notionSyncQueue.add(agentId);
  if (notionSyncTimer) return;
  // Debounce: batch all pending syncs after 5s
  notionSyncTimer = setTimeout(() => {
    const agents = [...notionSyncQueue];
    notionSyncQueue.clear();
    notionSyncTimer = null;
    flushNotionSync(agents).catch(e => console.error('[tavily-credits] Notion sync error:', e.message));
  }, 5000);
}

async function flushNotionSync(agentIds) {
  const token = process.env.NOTION_TOKEN;
  if (!token) {
    console.log('[tavily-credits] No NOTION_TOKEN — skipping Notion sync');
    return;
  }

  loadCreditState();
  for (const agentId of agentIds) {
    const pageId = NOTION_PAGE_MAP[agentId];
    if (!pageId) continue;

    const state = creditState[agentId];
    if (!state) continue;

    const pct = state.credits_total > 0 ? Math.round((state.credits_used / state.credits_total) * 100) : 0;
    const mode = canSearch(agentId).mode;

    const properties = {
      'Credits Used': { number: state.credits_used },
      'Credit %': { number: pct },
      'Credit Mode': { select: { name: mode === 'LOCKOUT_FALLBACK' ? 'LOCKOUT' : (mode === 'NORMAL' ? 'NORMAL' : mode) } },
      'Cycle Start': { date: { start: state.cycle_start } },
    };

    const body = JSON.stringify({ properties });
    try {
      await notionPatch(`https://api.notion.com/v1/pages/${pageId}`, body, token);
      console.log(`[tavily-credits] Notion sync: ${agentId} → ${state.credits_used}/${state.credits_total} (${pct}%, ${mode})`);
    } catch (e) {
      console.error(`[tavily-credits] Notion sync failed for ${agentId}:`, e.message);
    }
  }
}

function notionPatch(url, body, token) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname, path: u.pathname, method: 'PATCH',
      headers: {
        'Authorization': 'Bearer ' + token,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28',
        'Content-Length': Buffer.byteLength(body),
      }
    }, (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => {
        if (res.statusCode >= 400) reject(new Error(`${res.statusCode}: ${d.slice(0, 200)}`));
        else resolve(d);
      });
    });
    req.on('error', reject);
    req.write(body); req.end();
  });
}

// Full fleet sync — called by cron
async function syncAllToNotion() {
  loadCreditState();
  const agents = Object.keys(creditState).filter(id => NOTION_PAGE_MAP[id]);
  if (agents.length === 0) { console.log('[tavily-credits] No agents to sync'); return; }
  await flushNotionSync(agents);
  console.log(`[tavily-credits] Full Notion sync complete: ${agents.length} agents`);
}

// ─── END-OF-MONTH BURN CHECK ──────────────────────────────────────────────────

function getDaysUntilReset(agentId) {
  const state = getAgentState(agentId);
  const cycleStart = new Date(state.cycle_start);
  const nextReset = new Date(cycleStart);
  nextReset.setMonth(nextReset.getMonth() + 1);
  const now = new Date();
  const diff = Math.ceil((nextReset - now) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
}

function getBurnStatus(agentId) {
  const state = getAgentState(agentId);
  if (state.uses_fallback) return { action: 'NONE', reason: 'Fallback agent — no burn' };

  const daysLeft = getDaysUntilReset(agentId);
  const pctUsed = state.credits_total > 0 ? state.credits_used / state.credits_total : 0;
  const pctRemaining = 1 - pctUsed;
  const creditsRemaining = state.credits_total - state.credits_used;

  if (daysLeft <= 5 && pctRemaining < 0.02) {
    return { action: 'RATION', reason: `${daysLeft} days left, only ${creditsRemaining} credits — ration mode`, daysLeft, creditsRemaining };
  }
  if (daysLeft === 1) {
    return { action: 'FINAL_BURN', reason: `Last day! ${creditsRemaining} credits to burn`, daysLeft, creditsRemaining };
  }
  if (daysLeft <= 3 && pctRemaining > 0.10) {
    return { action: 'AGGRESSIVE_BURN', reason: `${daysLeft} days left, ${creditsRemaining} credits remaining (${Math.round(pctRemaining * 100)}%)`, daysLeft, creditsRemaining };
  }
  if (daysLeft >= 5 && daysLeft <= 15 && pctRemaining > 0.50) {
    return { action: 'UNDERUTILIZED', reason: `${daysLeft} days left, ${Math.round(pctRemaining * 100)}% credits unused — generate research tasks`, daysLeft, creditsRemaining };
  }

  return { action: 'NONE', reason: 'On track', daysLeft, creditsRemaining };
}

// Generate burn alerts + summary for all agents
async function runBurnCheck() {
  loadCreditState();
  const burnAgents = [];

  for (const [agentId, state] of Object.entries(creditState)) {
    if (state.uses_fallback || agentId === CRANSFORD_AGENT_ID) continue;
    const burn = getBurnStatus(agentId);
    if (burn.action === 'NONE') continue;

    // Prevent duplicate burn alerts per cycle
    if (!state.burn_alerts_sent) state.burn_alerts_sent = {};
    if (state.burn_alerts_sent[burn.action]) continue;
    state.burn_alerts_sent[burn.action] = true;
    saveCreditState();

    burnAgents.push({ agentId, ...burn });

    if (burn.action === 'UNDERUTILIZED' || burn.action === 'AGGRESSIVE_BURN' || burn.action === 'FINAL_BURN') {
      const msg = burn.action === 'FINAL_BURN'
        ? `:fire: *Tavily Final Burn* — \`${agentId}\`: ${burn.creditsRemaining} credits expire tomorrow. Use them for market research, competitor analysis, or content discovery.`
        : burn.action === 'AGGRESSIVE_BURN'
        ? `:zap: *Tavily Burn Alert* — \`${agentId}\`: ${burn.creditsRemaining} credits left, ${burn.daysLeft} days until reset. Consider queuing research tasks.`
        : `:bulb: *Tavily Underutilized* — \`${agentId}\`: ${Math.round((burn.creditsRemaining / state.credits_total) * 100)}% credits unused with ${burn.daysLeft} days left. Good time for research sweeps.`;

      await alertAgentChannel(agentId, msg);
    }

    if (burn.action === 'RATION') {
      const msg = `:hourglass: *Tavily Ration Mode* — \`${agentId}\`: only ${burn.creditsRemaining} credits left with ${burn.daysLeft} days to go. Critical searches only.`;
      await alertAgentChannel(agentId, msg);
    }
  }

  if (burnAgents.length > 0) {
    const summary = burnAgents.map(b => `• \`${b.agentId}\`: ${b.action} (${b.creditsRemaining} cr, ${b.daysLeft}d left)`).join('\n');
    await postSlackMessage(FLEET_CHANNEL_ID, `:calendar: *Tavily End-of-Month Burn Report*\n${summary}`);
  }

  return burnAgents;
}

// ─── FLEET SUMMARY ────────────────────────────────────────────────────────────

function getFleetSummary() {
  loadCreditState();
  const agents = Object.keys(creditState);
  const summary = agents.map(id => {
    const s = creditState[id];
    const pct = s.credits_total > 0 ? Math.round((s.credits_used / s.credits_total) * 100) : 0;
    const burn = getBurnStatus(id);
    return { agent: id, used: s.credits_used, total: s.credits_total, pct, mode: canSearch(id).mode, burn: burn.action, days_left: burn.daysLeft };
  });
  return summary.sort((a, b) => b.pct - a.pct);
}

// ─── MONTHLY RESET ────────────────────────────────────────────────────────────

function checkAndResetCycles() {
  loadCreditState();
  const now = new Date();
  let changed = false;
  for (const [agentId, state] of Object.entries(creditState)) {
    const cycleStart = new Date(state.cycle_start);
    const nextReset = new Date(cycleStart);
    nextReset.setMonth(nextReset.getMonth() + 1);
    if (now >= nextReset) {
      console.log(`[tavily-credits] Resetting cycle for ${agentId} (was ${state.credits_used}/${state.credits_total})`);
      state.credits_used = 0;
      state.cycle_start = now.toISOString().slice(0, 10);
      state.alerts_sent = { warning: false, throttle: false, lockout: false };
      state.burn_alerts_sent = {};
      changed = true;
    }
  }
  if (changed) {
    saveCreditState();
    syncAllToNotion().catch(() => {});
  }
}

module.exports = {
  canSearch,
  recordUsage,
  checkAlerts,
  getBurnStatus,
  getFleetSummary,
  checkAndResetCycles,
  loadCreditState,
  syncAllToNotion,
  runBurnCheck,
  FALLBACK_AGENTS,
  CRANSFORD_AGENT_ID,
};
