// daily-task-runner.js — Fleet-wide daily autonomous task execution trigger
// Runs once daily at 00:00 UTC (08:00 HKT) via PM2 cron.
// For each Slack-connected agent:
//   1. Queries Notion Tasks DB for Status="Not started" + Approval_Level="1-Auto" tasks owned by that agent
//   2. If found → POST to router with task list, agent executes autonomously
//   3. Respects daily session cap from agent-session-config.json
// Staggered 3s between fires to avoid thundering herd on Anthropic API.

'use strict';

// Load env from /root/.env (PM2 cron does not inherit shell env)
try { require('dotenv').config({ path: '/root/.env' }); } catch(e) {}

const fs   = require('fs');
const path = require('path');

const ROUTER_BASE         = 'http://localhost:18800';
const TASKS_DB_ID         = '2dd28547eaa781f59f3fe71e7632284f';
const NOTION_TOKEN        = process.env.NOTION_TOKEN;
const BOTS_SLACK_PATH     = '/opt/agent-router/bots-slack.json';
const SESSION_CONFIG_PATH = '/opt/agent-router/agent-session-config.json';
const STAGGER_MS          = 3000;
const LAST_RUN_PATH       = '/tmp/daily-runner-last-run.json';
const costAlerts          = require('/opt/agent-router/slack-cost-alerts');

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
  'work4mesoon':       'Work4MeSoon',
  'yahoo':             'Yahoo',
  'legaltoolclaw':    'LegalToolClaw',
  'golftoolclaw':    'GolfToolClaw',
};

// ── Session cap config ────────────────────────────────────────────────────────
let sessionConfig = { default_daily_sessions: 3, overrides: {} };
try {
  sessionConfig = JSON.parse(fs.readFileSync(SESSION_CONFIG_PATH, 'utf8'));
} catch (e) {
  console.error('[DAILY-RUNNER] Cannot load session config, using defaults: ' + e.message);
}

function getSessionCap(agentId) {
  return typeof sessionConfig.overrides[agentId] === 'number'
    ? sessionConfig.overrides[agentId]
    : sessionConfig.default_daily_sessions;
}

const TODAY = new Date().toISOString().slice(0, 10);
const SESSION_COUNTER_PATH = '/tmp/daily-runner-sessions-' + TODAY + '.json';

function loadSessionsToday() {
  try {
    if (fs.existsSync(SESSION_COUNTER_PATH)) return JSON.parse(fs.readFileSync(SESSION_COUNTER_PATH, 'utf8'));
  } catch (e) {}
  return {};
}

function saveSessionsToday(data) {
  try { fs.writeFileSync(SESSION_COUNTER_PATH, JSON.stringify(data), 'utf8'); }
  catch (e) { console.error('[DAILY-RUNNER] Cannot save session counter: ' + e.message); }
}

// ── Notion: fetch Not-started + 1-Auto tasks for a given owner tag ────────────
async function getReadyTasks(ownerTag) {
  try {
    const res = await fetch(
      'https://api.notion.com/v1/databases/' + TASKS_DB_ID + '/query',
      {
        method: 'POST',
        headers: {
          'Authorization':  'Bearer ' + NOTION_TOKEN,
          'Notion-Version': '2022-06-28',
          'Content-Type':   'application/json'
        },
        body: JSON.stringify({
          filter: {
            and: [
              { property: 'Owner',          multi_select: { contains: ownerTag } },
              { property: 'Status',         status:       { equals: 'Not started' } },
              { property: 'Approval_Level', select:       { equals: '1-Auto' } }
            ]
          },
          page_size: 10
        }),
        signal: AbortSignal.timeout(10000)
      }
    );
    if (!res.ok) {
      console.error('[DAILY-RUNNER] Notion query failed for ' + ownerTag + ': ' + res.status);
      return [];
    }
    const data = await res.json();
    return (data.results || []).map(function(page) {
      const titleProp = page.properties['Task'] || page.properties['title'] || page.properties['Name'];
      let title = '(untitled)';
      if (titleProp && titleProp.title && titleProp.title[0]) title = titleProp.title[0].plain_text;
      return { id: page.id, title: title, url: page.url };
    });
  } catch (e) {
    console.error('[DAILY-RUNNER] Notion exception for ' + ownerTag + ': ' + e.message);
    return [];
  }
}

// ── Fire the agent and return result ─────────────────────────────────────────
async function fireAgent(agentId, tasks) {
  const taskList = tasks.map(function(t, i) {
    return (i + 1) + '. ' + t.title + ' — ' + t.url;
  }).join('\n');

  const prompt =
    'DAILY_TASK_RUN — You have ' + tasks.length + ' task(s) ready for autonomous execution:\n\n' +
    taskList + '\n\n' +
    'Run your daily startup sequence (read MEMORY.md, check context), then execute each task in order. ' +
    'Mark each task In Progress before starting and Done when complete. ' +
    'Post a brief progress summary to your Slack channel when finished.';

  try {
    const res = await fetch(ROUTER_BASE + '/' + agentId, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ text: prompt, user: 'system-daily-runner' }),
      signal:  AbortSignal.timeout(30000)
    });
    if (res.ok) {
      console.log('[DAILY-RUNNER] ' + agentId + ' fired (' + tasks.length + ' tasks) ✓');
      return { ok: true };
    } else {
      console.error('[DAILY-RUNNER] ' + agentId + ' responded ' + res.status);
      return { ok: false, reason: 'http_' + res.status };
    }
  } catch (e) {
    console.error('[DAILY-RUNNER] ' + agentId + ' fire error: ' + e.message);
    return { ok: false, reason: e.message };
  }
}

function sleep(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  const hkt = new Date(Date.now() + 8*3600000).toISOString().replace('T', ' ').slice(0, 19);
  const startTs = new Date().toISOString();
  console.log('[DAILY-RUNNER] Starting run at ' + startTs + ' (HKT: ' + hkt + ')');

  if (!NOTION_TOKEN) { console.error('[DAILY-RUNNER] NOTION_TOKEN not set — aborting'); process.exit(1); }

  let bots;
  try { bots = JSON.parse(fs.readFileSync(BOTS_SLACK_PATH, 'utf8')); }
  catch (e) { console.error('[DAILY-RUNNER] Cannot read bots-slack.json: ' + e.message); process.exit(1); }

  const sessionsToday = loadSessionsToday();
  const agentIds = Object.keys(bots);
  let fired = 0, noTasks = 0, noMap = 0, capped = 0;
  const agentsFired = [], agentsErrored = [], agentsCapped = [], agentsNoTasks = [];

  for (const agentId of agentIds) {
    const ownerTag = OWNER_MAP[agentId];
    if (!ownerTag) { noMap++; continue; }

    const cap          = getSessionCap(agentId);
    const sessionsUsed = sessionsToday[agentId] || 0;
    if (sessionsUsed >= cap) {
      console.log('[DAILY-RUNNER] ' + agentId + ' — daily cap reached (' + sessionsUsed + '/' + cap + ')');
      costAlerts.costEventAlert('session_skipped', { agent: agentId });
      agentsCapped.push(agentId);
      capped++;
      continue;
    }

    const tasks = await getReadyTasks(ownerTag);
    if (tasks.length === 0) {
      console.log('[DAILY-RUNNER] ' + agentId + ' — no auto tasks');
      agentsNoTasks.push(agentId);
      noTasks++;
      continue;
    }

    console.log('[DAILY-RUNNER] ' + agentId + ' — ' + tasks.length + ' task(s), firing (session ' + (sessionsUsed + 1) + '/' + cap + ')');
    tasks.forEach(function(t) { console.log('[DAILY-RUNNER]   · ' + t.title); });

    sessionsToday[agentId] = sessionsUsed + 1;
    saveSessionsToday(sessionsToday);

    const result = await fireAgent(agentId, tasks);
    if (result.ok) {
      agentsFired.push(agentId);
      fired++;
    } else {
      agentsErrored.push({ agent: agentId, reason: result.reason });
      console.error('[DAILY-RUNNER] ' + agentId + ' fire failed: ' + result.reason);
    }
    await sleep(STAGGER_MS);
  }

  const summary = '[DAILY-RUNNER] Done. Fired: ' + fired + ' | No tasks: ' + noTasks + ' | No map: ' + noMap + ' | Capped: ' + capped + ' | Errors: ' + agentsErrored.length;
  console.log(summary);

  // Write structured summary for fleet-watchdog to read
  try {
    fs.writeFileSync(LAST_RUN_PATH, JSON.stringify({
      ts:            startTs,
      hkt:           hkt,
      fired:         fired,
      no_tasks:      noTasks,
      no_map:        noMap,
      capped:        capped,
      errors:        agentsErrored.length,
      agents_fired:  agentsFired,
      agents_errored: agentsErrored,
      agents_capped: agentsCapped
    }), 'utf8');
  } catch (e) {
    console.error('[DAILY-RUNNER] Could not write last-run summary: ' + e.message);
  }

  await sleep(3000);
}

main().catch(function(e) {
  console.error('[DAILY-RUNNER] Fatal: ' + e.message);
  process.exit(1);
});
