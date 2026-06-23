// surprise-me-trigger.js — SURPRISE_ME idle agent trigger
// Runs every 6h via PM2 cron. For each Slack-connected agent:
//   1. Checks Notion Tasks DB for any "Not started" tasks assigned to that agent
//   2. If none found → fire-and-forget POST to the router (no wait for Claude response)
// Staggered 2s between fire-and-forget requests to avoid thundering herd.
// CK-FLEET-COST-002: Daily session caps enforced per agent-session-config.json

'use strict';

// Load env from /root/.env (PM2 cron does not inherit shell env)
try { require('dotenv').config({ path: '/root/.env' }); } catch(e) {}

const fs   = require('fs');
const path = require('path');

const ROUTER_BASE          = 'http://localhost:18800';
const TASKS_DB_ID          = '2dd28547eaa781f59f3fe71e7632284f';
const NOTION_TOKEN         = process.env.NOTION_TOKEN;
const BOTS_SLACK_PATH      = '/opt/agent-router/bots-slack.json';
const AGENTS_ROOT          = '/root/rag/agents';
const STAGGER_MS           = 2000;  // 2s between fires — just enough to not flood
const SESSION_CONFIG_PATH  = '/opt/agent-router/agent-session-config.json';
const costAlerts           = require('/opt/agent-router/slack-cost-alerts'); // CK-FLEET-COST-002

// ── CK-FLEET-COST-002: Session cap config ─────────────────────────────────────
let sessionConfig = { default_daily_sessions: 3, overrides: {} };
try {
  sessionConfig = JSON.parse(fs.readFileSync(SESSION_CONFIG_PATH, 'utf8'));
  console.log('[SURPRISE-ME] Session config loaded: default=' + sessionConfig.default_daily_sessions + ' overrides=' + JSON.stringify(sessionConfig.overrides));
} catch (e) {
  console.error('[SURPRISE-ME] Cannot load session config, using defaults: ' + e.message);
}

function getSessionCap(agentId) {
  return typeof sessionConfig.overrides[agentId] === 'number'
    ? sessionConfig.overrides[agentId]
    : sessionConfig.default_daily_sessions;
}

// In-memory session counter — resets at process restart (runs once per 6h cron invocation)
// sessions_today tracks how many sessions have been triggered this process lifetime.
// Since surprise-me-trigger is a one-shot script, this resets each cron run naturally.
// For accumulation across runs we track via a temp file reset at UTC midnight.
const SESSION_COUNTER_PATH = '/tmp/surprise-me-sessions-' + new Date().toISOString().slice(0, 10) + '.json';

function loadSessionsToday() {
  try {
    if (fs.existsSync(SESSION_COUNTER_PATH)) {
      return JSON.parse(fs.readFileSync(SESSION_COUNTER_PATH, 'utf8'));
    }
  } catch (e) {}
  return {};
}

function saveSessionsToday(data) {
  try {
    fs.writeFileSync(SESSION_COUNTER_PATH, JSON.stringify(data), 'utf8');
  } catch (e) {
    console.error('[SURPRISE-ME] Cannot save session counter: ' + e.message);
  }
}

const OWNER_MAP = {
  '14thecube':         '14theCube',
  '12eblock5':         '12eblock5',
  'theargame':         'TheARgame',
  'ballsandbikes':     'BallsAndBikes',
  'boxingtool':        'BoxingTool',
  'brainintuition':    'BrainIntuition',
  'contrapreneurs':    'Contrapreneurs',
  'cransford':         'Cransford',
  'dolphinsintuition': 'DolphinsIntuition',
  'elobabe':           'EloBabe',
  'fractalhomes':      'FractalHomes',
  'holodive':          'HoloDive',
  'hotmail':           'Hotmail',
  'lifescan':          'LifeScan',
  'livingart':         'LivingArtConcept',
  'lovecats':          'LoveCatsClaw',
  'myprivacytool':     'MyPrivacyTool',
  'nowtrax':           'NowTraxClaw',
  'rusutsu':           'Rusutsu',
  'salestool':         'SalesTool',
  'sijahtra':          'Sijahtra',
  'sunsetutila':       'SunsetUtila',
  'testingnt69':       'TestingNT69',
  'testingnt7':        'TestingNT7',
  'work4mesoon':       'Work4MeSoon',
  'yahoo':             'Yahoo',
  'ybike':             'Ybike',
  'legaltoolclaw':    'LegalToolClaw',
  'golftoolclaw':    'GolfToolClaw',
};

async function hasOpenTasks(ownerName) {
  if (!NOTION_TOKEN) return true;
  try {
    const res = await fetch(
      'https://api.notion.com/v1/databases/' + TASKS_DB_ID + '/query',
      {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + NOTION_TOKEN,
          'Notion-Version': '2022-06-28',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          filter: {
            and: [
              { property: 'Owner',  multi_select: { contains: ownerName } },
              { property: 'Status', status:       { equals: 'Not started' } }
            ]
          },
          page_size: 1
        }),
        signal: AbortSignal.timeout(10000)
      }
    );
    if (!res.ok) {
      console.error('[SURPRISE-ME] Notion query failed for ' + ownerName + ': ' + res.status);
      return true;
    }
    const data = await res.json();
    return data.results && data.results.length > 0;
  } catch (e) {
    console.error('[SURPRISE-ME] Notion query exception for ' + ownerName + ': ' + e.message);
    return true;
  }
}

function fireAndForget(agentId) {
  // POST and immediately resolve — do NOT await the Claude response
  fetch(ROUTER_BASE + '/' + agentId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: 'SURPRISE_ME — your task queue is empty. Check your SURPRISE_ME.md and initiate one self-directed task if appropriate.',
      user: 'system-cron'
    })
  })
  .then(res => {
    if (res.ok) console.log('[SURPRISE-ME] ' + agentId + ' responded OK ✓');
    else console.error('[SURPRISE-ME] ' + agentId + ' responded ' + res.status);
  })
  .catch(e => console.error('[SURPRISE-ME] ' + agentId + ' fire error: ' + e.message));
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
  console.log('[SURPRISE-ME] Starting run at ' + new Date().toISOString());

  // Print session cap table at startup (always, before NOTION_TOKEN check)
  console.log('[SURPRISE-ME] Session cap table (CK-FLEET-COST-002):');
  const allAgents = Object.keys(OWNER_MAP);
  allAgents.forEach(function(a) {
    console.log('  ' + a + ': ' + getSessionCap(a) + ' sessions/day');
  });

  if (!NOTION_TOKEN) {
    console.error('[SURPRISE-ME] NOTION_TOKEN not set — aborting');
    process.exit(1);
  }

  // Load today's session counters
  var sessionsToday = loadSessionsToday();

  let bots;
  try {
    bots = JSON.parse(fs.readFileSync(BOTS_SLACK_PATH, 'utf8'));
  } catch (e) {
    console.error('[SURPRISE-ME] Cannot read bots-slack.json: ' + e.message);
    process.exit(1);
  }

  const agentIds = Object.keys(bots);
  let triggered = 0, skipped = 0, noFile = 0, capped = 0;

  for (const agentId of agentIds) {
    const surprisePath = path.join(AGENTS_ROOT, agentId, 'SURPRISE_ME.md');
    if (!fs.existsSync(surprisePath)) {
      console.log('[SURPRISE-ME] ' + agentId + ' — no SURPRISE_ME.md, skipping');
      noFile++;
      continue;
    }

    const ownerName = OWNER_MAP[agentId];
    if (!ownerName) {
      console.log('[SURPRISE-ME] ' + agentId + ' — no owner mapping, skipping');
      skipped++;
      continue;
    }

    // CK-FLEET-COST-002: Enforce daily session cap
    const cap = getSessionCap(agentId);
    const sessionsUsed = sessionsToday[agentId] || 0;
    if (sessionsUsed >= cap) {
      console.log(JSON.stringify({ event: 'session_skipped', agent: agentId, reason: 'daily_cap_reached', cap: cap, used: sessionsUsed }));
      costAlerts.costEventAlert('session_skipped', { agent: agentId });
      capped++;
      continue;
    }

    const busy = await hasOpenTasks(ownerName);
    if (busy) {
      console.log('[SURPRISE-ME] ' + agentId + ' — has open tasks, skipping');
      skipped++;
    } else {
      console.log('[SURPRISE-ME] ' + agentId + ' — IDLE, firing (session ' + (sessionsUsed + 1) + '/' + cap + ')');
      sessionsToday[agentId] = sessionsUsed + 1;
      saveSessionsToday(sessionsToday);
      fireAndForget(agentId);
      triggered++;
      await sleep(STAGGER_MS);
    }
  }

  console.log('[SURPRISE-ME] Done. Fired: ' + triggered + ' | Busy: ' + skipped + ' | No file: ' + noFile + ' | Capped: ' + capped);
  // Give fire-and-forget requests a moment to connect before process exits
  await sleep(3000);
}

main().catch(e => {
  console.error('[SURPRISE-ME] Unexpected fatal: ' + e.message);
  process.exit(1);
});
