'use strict';
// fleet-watchdog.js -- CK-HEALTH passive heartbeat watchdog
// PM2 cron_restart every 15 min. Reads heartbeat JSONL, alerts Slack on silence.
// Enhanced: includes infrastructure diagnostics + cluster event detection in alert.
require('dotenv').config();

const fs          = require('fs');
const http        = require('http');
const https       = require('https');
const fleetConfig = require('./lib/fleet-config');

const LOG_PATH        = fleetConfig.heartbeatLogPath;
const TTL_MS          = fleetConfig.heartbeatTTLMinutes * 60 * 1000;
const SLACK_CH        = fleetConfig.alertSlackChannel;
const SLACK_TOKEN     = process.env.SLACK_CRANSFORD_BOT_TOKEN || process.env.SLACK_BOT_TOKEN;
const LAST_RUN_PATH   = '/tmp/daily-runner-last-run.json';
// Cluster event: N+ agents went silent within the same 30-min window
const CLUSTER_THRESHOLD = 3;
const CLUSTER_WINDOW_MS = 30 * 60 * 1000;

function readHeartbeats() {
  if (!fs.existsSync(LOG_PATH)) return {};
  const lines = fs.readFileSync(LOG_PATH, 'utf8').trim().split('\n').filter(Boolean);
  const latest = {};
  for (let i = 0; i < lines.length; i++) {
    try {
      const entry = JSON.parse(lines[i]);
      if (!entry.agent || !entry.timestamp) continue;
      const t = new Date(entry.timestamp).getTime();
      if (!latest[entry.agent] || t > latest[entry.agent]) latest[entry.agent] = t;
    } catch(e) {}
  }
  return latest;
}

// ── Infrastructure health checks ──────────────────────────────────────────────
function httpGetLocal(port, path) {
  return new Promise(function(resolve) {
    const req = http.request(
      { hostname: '127.0.0.1', port: port, path: path, method: 'GET' },
      function(res) {
        let data = '';
        res.on('data', function(d) { data += d; });
        res.on('end', function() {
          try { resolve({ up: true, status: res.statusCode, body: JSON.parse(data) }); }
          catch(e) { resolve({ up: true, status: res.statusCode, body: {} }); }
        });
      }
    );
    req.setTimeout(2000, function() { req.destroy(); resolve({ up: false, reason: 'timeout' }); });
    req.on('error', function(e) { resolve({ up: false, reason: e.code || e.message }); });
    req.end();
  });
}

async function checkInfra() {
  const router      = await httpGetLocal(18800, '/health');
  const notionProxy = await httpGetLocal(19000, '/health');

  let routerLine, proxyLine;

  if (router.up && router.status === 200) {
    const uptimeSec = router.body && router.body.uptime ? Math.round(router.body.uptime) : null;
    const uptimeStr = uptimeSec !== null ? ' (uptime ' + formatUptime(uptimeSec) + ')' : '';
    const unstable  = uptimeSec !== null && uptimeSec < 300; // < 5 min = recently crashed
    routerLine = ':large_green_circle: *Agent Router* up' + uptimeStr + (unstable ? ' — :warning: recently restarted' : '');
  } else {
    routerLine = ':red_circle: *Agent Router* DOWN (' + (router.reason || 'unreachable') + ') — agents cannot receive triggers';
  }

  if (notionProxy.up && notionProxy.status === 200) {
    const uptimeSec = notionProxy.body && notionProxy.body.uptime ? Math.round(parseFloat(notionProxy.body.uptime)) : null;
    const uptimeStr = uptimeSec !== null ? ' (uptime ' + formatUptime(uptimeSec) + ')' : '';
    const unstable  = uptimeSec !== null && uptimeSec < 300;
    proxyLine = ':large_green_circle: *Notion Proxy* up' + uptimeStr + (unstable ? ' — :warning: recently restarted' : '');
  } else {
    proxyLine = ':red_circle: *Notion Proxy* DOWN (' + (notionProxy.reason || 'unreachable') + ') — heartbeats cannot be logged';
  }

  return { routerLine, proxyLine };
}

function formatUptime(sec) {
  if (sec < 60)   return sec + 's';
  if (sec < 3600) return Math.floor(sec / 60) + 'm';
  return Math.floor(sec / 3600) + 'h ' + Math.floor((sec % 3600) / 60) + 'm';
}

// ── Daily runner status ───────────────────────────────────────────────────────
function readDailyRunnerStatus() {
  try {
    if (!fs.existsSync(LAST_RUN_PATH)) return null;
    const data = JSON.parse(fs.readFileSync(LAST_RUN_PATH, 'utf8'));
    return data;
  } catch(e) { return null; }
}

function dailyRunnerLine(data, nowMs) {
  if (!data) return ':grey_question: *Daily Runner* no run record found — has it ever fired?';

  const ageMs  = nowMs - new Date(data.ts).getTime();
  const ageH   = Math.round(ageMs / 3600000 * 10) / 10;
  const ranStr = ageH < 24 ? 'ran today at ' + data.hkt.slice(11, 16) + ' HKT'
                            : 'last ran ' + Math.floor(ageH) + 'h ago at ' + data.hkt.slice(11, 16) + ' HKT';

  const parts = [
    'fired ' + data.fired,
    'no-tasks ' + data.no_tasks,
    'capped ' + data.capped
  ];
  if (data.errors > 0) {
    const errNames = (data.agents_errored || []).map(function(e) { return e.agent; }).join(' ');
    parts.push(':warning: ' + data.errors + ' router error(s): ' + errNames);
  }

  const icon = (data.fired === 0 && data.errors === 0) ? ':white_check_mark:' : (data.errors > 0 ? ':warning:' : ':white_check_mark:');
  return icon + ' *Daily Runner* ' + ranStr + ' — ' + parts.join(', ');
}

// ── Cluster event detection ───────────────────────────────────────────────────
// If N+ agents last-heartbeated within the same 30-min window, it's likely
// an infrastructure outage rather than individual agent failures.
function detectClusterEvent(silent) {
  if (silent.length < CLUSTER_THRESHOLD) return null;

  const windows = {};
  for (let i = 0; i < silent.length; i++) {
    const key = Math.floor(silent[i].lastMs / CLUSTER_WINDOW_MS);
    if (!windows[key]) windows[key] = [];
    windows[key].push(silent[i]);
  }

  const biggest = Object.values(windows).sort(function(a, b) { return b.length - a.length; })[0];
  if (biggest.length < CLUSTER_THRESHOLD) return null;

  return {
    count:  biggest.length,
    at:     formatHKT(biggest[0].lastMs),
    agents: biggest.map(function(s) { return s.agent; })
  };
}


// ── Severity categorization ───────────────────────────────────────────────────
function categorizeBySeverity(silent) {
  const critical = [];  // 24+ hours
  const high = [];      // 12-24 hours  
  const low = [];       // 3-12 hours
  
  for (let i = 0; i < silent.length; i++) {
    const hours = Math.round(silent[i].ageMs / 3600000);
    if (hours >= 24) critical.push(silent[i]);
    else if (hours >= 12) high.push(silent[i]);
    else low.push(silent[i]);
  }
  
  return { critical, high, low };
}

// ── Slack ─────────────────────────────────────────────────────────────────────
function sendSlackAlert(text) {
  if (!SLACK_TOKEN) {
    console.warn('[fleet-watchdog] No SLACK token -- console only:\n' + text);
    return;
  }
  const body = JSON.stringify({ channel: SLACK_CH, text: text });
  const req = https.request({
    hostname: 'slack.com',
    path: '/api/chat.postMessage',
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + SLACK_TOKEN,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body)
    }
  }, function(res) {
    var data = '';
    res.on('data', function(d) { data += d; });
    res.on('end', function() {
      try {
        var r = JSON.parse(data);
        if (!r.ok) console.error('[fleet-watchdog] Slack error:', r.error);
        else console.log('[fleet-watchdog] Alert sent OK');
      } catch(ex) {}
    });
  });
  req.on('error', function(e) { console.error('[fleet-watchdog] request error:', e.message); });
  req.write(body);
  req.end();
}

// ── Formatting helpers ────────────────────────────────────────────────────────
function ordinal(n) {
  var s = ['th', 'st', 'nd', 'rd'];
  var v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function formatDuration(totalMin) {
  var h = Math.floor(totalMin / 60);
  var m = totalMin % 60;
  if (h === 0) return m + 'min';
  if (m === 0) return h + 'h';
  return h + 'h ' + m + 'min';
}

function formatHKT(tsMs) {
  var DAYS   = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  var MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  var d    = new Date(tsMs + 8 * 60 * 60 * 1000);
  var hh   = d.getUTCHours();
  var mm   = String(d.getUTCMinutes()).padStart(2, '0');
  var ampm = hh >= 12 ? 'PM' : 'AM';
  return DAYS[d.getUTCDay()] + ' ' + ordinal(d.getUTCDate()) + ' ' + MONTHS[d.getUTCMonth()] +
         ' at ' + String(hh).padStart(2, '0') + ':' + mm + ' ' + ampm + ' HKT';
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function run() {
  var now        = Date.now();
  var heartbeats = readHeartbeats();
  var agents     = Object.keys(heartbeats);
  console.log('[fleet-watchdog]', new Date().toISOString(), '-- checking', agents.length, 'agents, TTL', fleetConfig.heartbeatTTLMinutes, 'min');

  if (agents.length === 0) {
    console.log('[fleet-watchdog] No heartbeat data yet -- skipping');
    process.exit(0);
  }

  var silent = [];
  for (var i = 0; i < agents.length; i++) {
    var agent  = agents[i];
    var lastMs = heartbeats[agent];
    var ageMs  = now - lastMs;
    if (ageMs > TTL_MS) {
      silent.push({ agent: agent, lastMs: lastMs, ageMs: ageMs, ageMin: Math.round(ageMs / 60000) });
    }
  }

  if (silent.length === 0) {
    console.log('[fleet-watchdog] All', agents.length, 'agents within TTL -- OK');
    process.exit(0);
  }

  // Longest silence first
  silent.sort(function(a, b) { return b.ageMs - a.ageMs; });

  // ── Run diagnostics (best-effort, never crash) ────────────────────────────
  var infra = { routerLine: ':grey_question: *Agent Router* check failed', proxyLine: ':grey_question: *Notion Proxy* check failed' };
  try { infra = await checkInfra(); } catch(e) { console.warn('[fleet-watchdog] infra check error:', e.message); }

  var dailyData = readDailyRunnerStatus();
  var dailyLine = dailyRunnerLine(dailyData, now);
  var clusterEvent = detectClusterEvent(silent);

  // ── Build alert ───────────────────────────────────────────────────────────
  console.warn('[fleet-watchdog] SILENT AGENTS:', silent.length);

  var threshold = formatDuration(fleetConfig.heartbeatTTLMinutes);

  var diagBlock = ':mag: *Infrastructure*\n' +
                  '• ' + infra.routerLine + '\n' +
                  '• ' + infra.proxyLine + '\n' +
                  '• ' + dailyLine;

  var clusterBlock = '';
  if (clusterEvent) {
    clusterBlock = '\n\n:boom: *Cluster event:* ' + clusterEvent.count + ' agents went silent in the same 30-min window on ' + clusterEvent.at +
                   ' — probable infrastructure outage (' + clusterEvent.agents.join(', ') + ')';
  }

  var severity = categorizeBySeverity(silent);
  var agentBlock = '';
  
  if (severity.critical.length > 0) {
    agentBlock += '*🔴 CRITICAL (24h+) — ACTION REQUIRED*\n';
    agentBlock += '_Dead or unrecoverable agents affecting business operations_\n';
    agentBlock += '_→ Investigate root cause: check logs, infrastructure, deployment status_\n';
    agentBlock += '_→ Restart or redeploy affected agents immediately_\n';
    agentBlock += '_→ If phantom agent (registered but not running): remove from monitoring_\n\n';
    severity.critical.forEach(function(s) {
      agentBlock += '• ' + s.agent + ' — Silent: ' + formatDuration(s.ageMin) + ' | Last seen: ' + formatHKT(s.lastMs) + '\n';
    });
  }
  
  if (severity.high.length > 0) {
    agentBlock += (severity.critical.length > 0 ? '\n' : '') + '*🟡 HIGH (12-24h) — Investigate today*\n';
    agentBlock += '_Agents offline for extended period; may cause task queue backlog_\n';
    agentBlock += '_→ Check recent changes or deployments that may have caused outage_\n';
    agentBlock += '_→ Verify no infrastructure issues (network, cloud platform, dependencies)_\n';
    agentBlock += '_→ Prioritize restart within business hours_\n\n';
    severity.high.forEach(function(s) {
      agentBlock += '• ' + s.agent + ' — Silent: ' + formatDuration(s.ageMin) + ' | Last seen: ' + formatHKT(s.lastMs) + '\n';
    });
  }
  
  if (severity.low.length > 0) {
    agentBlock += (severity.critical.length > 0 || severity.high.length > 0 ? '\n' : '') + '*🟢 LOW (3-12h) — Monitor*\n';
    agentBlock += '_Recently silent; may be transient issue or routine restart_\n';
    agentBlock += '_→ Check if expected maintenance or restart cycle_\n';
    agentBlock += '_→ Watch for recovery; escalate if silence extends beyond 12h_\n\n';
    severity.low.forEach(function(s) {
      agentBlock += '• ' + s.agent + ' — Silent: ' + formatDuration(s.ageMin) + ' | Last seen: ' + formatHKT(s.lastMs) + '\n';
    });
  }

  var fullAlert =
    ':warning: *Fleet Watchdog — Silent Agents (' + silent.length + ')* _· threshold: ' + threshold + '_\n\n' +
    diagBlock +
    clusterBlock +
    '\n\n' + agentBlock;

  console.warn(fullAlert);
  sendSlackAlert(fullAlert);
}

run().catch(function(e) {
  console.error('[fleet-watchdog] Fatal error in run():', e.message);
  process.exit(1);
});
