// CK-512: Rate Limiting & Kill Switch — per-agent state tracking
'use strict';

const https = require('https');

const RATE_LIMIT_CONFIG = {
  HARD_LIMIT: 20,
  BURST_LIMIT: 5,
  BURST_PAUSE_MS: 60 * 1000,
  FAILURE_COOLDOWN_SHORT: 2 * 60 * 1000,
  FAILURE_COOLDOWN_LONG: 10 * 60 * 1000,
  FAILURE_ESCALATE_THRESHOLD: 6,
  COST_ALERT_HOURLY: 50,
  COST_ALERT_DAILY: 100,
  HOUR_MS: 60 * 60 * 1000,
  DAY_MS: 24 * 60 * 60 * 1000,
};

const SLACK_BOT_TOKEN = process.env.SLACK_CRANSFORD_BOT_TOKEN || process.env.SLACK_BOT_TOKEN;
const ALERTS_CHANNEL = process.env.SLACK_ALERTS_CHANNEL_ID || process.env.OPENCLAW_ALERTS_CHANNEL || 'C0AP3KPBWEB';

// Per-agent in-memory state (resets on process restart)
const agentState = {};

function getState(agentId) {
  if (!agentState[agentId]) {
    agentState[agentId] = {
      taskTimestamps: [],
      consecutiveFailures: 0,
      cooldownUntil: 0,
      costHourly: { total: 0, windowStart: Date.now() },
      costDaily: { total: 0, windowStart: Date.now() },
      lastEscalationTs: 0,
    };
  }
  return agentState[agentId];
}

function pruneTimestamps(state, now) {
  const cutoff = now - RATE_LIMIT_CONFIG.HOUR_MS;
  state.taskTimestamps = state.taskTimestamps.filter(ts => ts > cutoff);
}

function resetCostWindow(bucket, windowMs, now) {
  if (now - bucket.windowStart > windowMs) {
    bucket.total = 0;
    bucket.windowStart = now;
  }
}

function checkRateLimit(agentId) {
  const now = Date.now();
  const state = getState(agentId);

  // 1. Cooldown check
  if (now < state.cooldownUntil) {
    const waitMs = state.cooldownUntil - now;
    return { allowed: false, reason: 'COOLDOWN', waitMs, failures: state.consecutiveFailures };
  }

  // 2. Hourly hard limit
  pruneTimestamps(state, now);
  if (state.taskTimestamps.length >= RATE_LIMIT_CONFIG.HARD_LIMIT) {
    const oldest = state.taskTimestamps[0];
    const waitMs = oldest + RATE_LIMIT_CONFIG.HOUR_MS - now;
    return { allowed: false, reason: 'HOURLY_LIMIT', waitMs };
  }

  // 3. Burst limit — 5 consecutive without 1-min pause
  const recent = state.taskTimestamps.slice(-RATE_LIMIT_CONFIG.BURST_LIMIT);
  if (recent.length >= RATE_LIMIT_CONFIG.BURST_LIMIT) {
    const burstStart = recent[0];
    if (now - burstStart < RATE_LIMIT_CONFIG.BURST_PAUSE_MS) {
      const waitMs = burstStart + RATE_LIMIT_CONFIG.BURST_PAUSE_MS - now;
      return { allowed: false, reason: 'BURST_LIMIT', waitMs };
    }
  }

  // 4. Cost window resets
  resetCostWindow(state.costHourly, RATE_LIMIT_CONFIG.HOUR_MS, now);
  resetCostWindow(state.costDaily, RATE_LIMIT_CONFIG.DAY_MS, now);

  // 5. Cost alerts (warn but allow)
  const costWarnings = [];
  if (state.costHourly.total >= RATE_LIMIT_CONFIG.COST_ALERT_HOURLY) {
    costWarnings.push(`hourly=$${state.costHourly.total.toFixed(2)}`);
  }
  if (state.costDaily.total >= RATE_LIMIT_CONFIG.COST_ALERT_DAILY) {
    costWarnings.push(`daily=$${state.costDaily.total.toFixed(2)}`);
  }

  return { allowed: true, reason: 'WITHIN_LIMITS', costWarnings: costWarnings.length ? costWarnings : undefined };
}

function recordTaskStart(agentId) {
  const state = getState(agentId);
  state.taskTimestamps.push(Date.now());
}

function recordTaskSuccess(agentId, costUsd) {
  const state = getState(agentId);
  state.consecutiveFailures = 0;
  if (typeof costUsd === 'number' && costUsd > 0) {
    state.costHourly.total += costUsd;
    state.costDaily.total += costUsd;
  }
}

function recordTaskFailure(agentId, costUsd) {
  const now = Date.now();
  const state = getState(agentId);
  state.consecutiveFailures++;

  if (typeof costUsd === 'number' && costUsd > 0) {
    state.costHourly.total += costUsd;
    state.costDaily.total += costUsd;
  }

  const f = state.consecutiveFailures;
  if (f >= RATE_LIMIT_CONFIG.FAILURE_ESCALATE_THRESHOLD) {
    state.cooldownUntil = now + RATE_LIMIT_CONFIG.FAILURE_COOLDOWN_LONG;
    escalateToAlerts(agentId, f);
  } else if (f >= 4) {
    state.cooldownUntil = now + RATE_LIMIT_CONFIG.FAILURE_COOLDOWN_LONG;
  } else if (f >= 2) {
    state.cooldownUntil = now + RATE_LIMIT_CONFIG.FAILURE_COOLDOWN_SHORT;
  }

  console.log(`[CK-512] ${agentId}: failure #${f}, cooldownUntil=${state.cooldownUntil > now ? new Date(state.cooldownUntil).toISOString() : 'none'}`);
}

function escalateToAlerts(agentId, failureCount) {
  const now = Date.now();
  const state = getState(agentId);
  // Debounce: max once per 10 minutes per agent
  if (now - state.lastEscalationTs < RATE_LIMIT_CONFIG.FAILURE_COOLDOWN_LONG) return;
  state.lastEscalationTs = now;

  const text = `🚨 *CK-512 Escalation*: Agent \`${agentId}\` hit ${failureCount} consecutive failures. 10-min cooldown applied. Manual review recommended.`;
  console.error(`[CK-512] ESCALATION: ${agentId} — ${failureCount} consecutive failures`);

  if (!SLACK_BOT_TOKEN) {
    console.warn('[CK-512] No SLACK_BOT_TOKEN — escalation logged only');
    return;
  }

  const payload = JSON.stringify({ channel: ALERTS_CHANNEL, text });
  const opts = {
    hostname: 'slack.com',
    path: '/api/chat.postMessage',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${SLACK_BOT_TOKEN}`,
      'Content-Length': Buffer.byteLength(payload),
    },
  };
  const req = https.request(opts, (res) => {
    let d = '';
    res.on('data', c => d += c);
    res.on('end', () => {
      if (res.statusCode !== 200) console.error(`[CK-512] Slack alert failed: ${res.statusCode} ${d}`);
    });
  });
  req.on('error', e => console.error(`[CK-512] Slack alert error: ${e.message}`));
  req.write(payload);
  req.end();
}

function getAgentState(agentId) {
  return getState(agentId);
}

function _resetForTest() {
  Object.keys(agentState).forEach(k => delete agentState[k]);
}

module.exports = {
  checkRateLimit,
  recordTaskStart,
  recordTaskSuccess,
  recordTaskFailure,
  getAgentState,
  RATE_LIMIT_CONFIG,
  _resetForTest,
};
