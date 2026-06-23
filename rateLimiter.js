/**
 * CK-512: Per-Agent Rate Limiting & Cost Alerts
 *
 * Enforces:
 *   - 20 tasks/hour hard limit per agent
 *   - 5-task burst detection (5 tasks in <60s)
 *   - Failure cooldown (2min after 2 failures, 10min after 4+)
 *   - 6+ consecutive failures → Slack escalation
 *   - Cost alerts: >$50/hr DM, >$100/day escalate
 *
 * Kill switch is handled separately by CK-517 (port 18795).
 *
 * Usage in agent-router/index.js:
 *   const { checkRateLimit, recordTaskOutcome } = require('./rateLimiter');
 *   // Before dispatching:
 *   const check = checkRateLimit(agentId);
 *   if (!check.allowed) return res.status(429).json({ error: check.reason, ... });
 *   // After task completes:
 *   recordTaskOutcome(agentId, { success: true/false, cost_usd: 0.05 });
 */

// ── Configuration (overridable via env) ─────────────────────────────────────
const CONFIG = {
  HOURLY_LIMIT:        parseInt(process.env.CK512_HOURLY_LIMIT, 10) || 20,
  BURST_COUNT:         parseInt(process.env.CK512_BURST_COUNT, 10)  || 5,
  BURST_WINDOW_MS:     parseInt(process.env.CK512_BURST_WINDOW_MS, 10) || 60000,
  COOLDOWN_2_FAIL_MS:  120000,   // 2 minutes
  COOLDOWN_4_FAIL_MS:  600000,   // 10 minutes
  ESCALATION_THRESHOLD: 6,       // consecutive failures before Slack alert
  COST_HOURLY_ALERT:   parseFloat(process.env.CK512_COST_HOURLY_ALERT) || 50,
  COST_DAILY_ALERT:    parseFloat(process.env.CK512_COST_DAILY_ALERT)  || 100,
  DRY_RUN:             process.env.CK512_DRY_RUN === 'true',
  DAILY_BUDGET_CAP:    parseFloat(process.env.CK512_DAILY_BUDGET_CAP) || 5.00,
};

// ── HKT noon helpers (reset boundary: 04:00 UTC = 12:00 noon HKT) ──────────
const HKT_OFFSET_MS = 14400000; // 4 h in ms

/** Returns YYYY-MM-DD string identifying the current noon-HKT day period. */
function hktDayKey() {
  var epochMs = Date.now();
  return new Date(epochMs - HKT_OFFSET_MS).toISOString().slice(0, 10);
}

/** Returns Unix-ms of the start of the current noon-HKT period. */
function hktNoonPeriodStart() {
  var epochMs = Date.now();
  return Math.floor((epochMs - HKT_OFFSET_MS) / 86400000) * 86400000 + HKT_OFFSET_MS;
}

/** Returns ms until the next noon-HKT reset (04:00 UTC). */
function msUntilNextHktNoon() {
  return hktNoonPeriodStart() + 86400000 - Date.now();
}

// ── Per-agent state (in-memory, resets on restart — acceptable for MVP) ─────
// Key: agentId → { tasksThisHour: [timestamp], consecutiveFailures, lastTaskTime, costThisHour, costToday, hourStart, dayStart }
const agentState = new Map();

function getState(agentId) {
  if (!agentState.has(agentId)) {
    const now = Date.now();
    agentState.set(agentId, {
      tasksThisHour: [],
      consecutiveFailures: 0,
      lastTaskTime: null,
      costThisHour: 0,
      costToday: 0,
      hourStart: now,
      dayStart: hktNoonPeriodStart(),
    });
  }
  return agentState.get(agentId);
}

function pruneOldTasks(state) {
  const oneHourAgo = Date.now() - (60 * 60 * 1000);
  state.tasksThisHour = state.tasksThisHour.filter(t => t > oneHourAgo);
}

function resetHourlyCostIfNeeded(state) {
  const now = Date.now();
  if (now - state.hourStart > 3600000) {
    state.costThisHour = 0;
    state.hourStart = now;
  }
  // Reset daily cost at noon HKT (04:00 UTC) period boundary
  var _ps = hktNoonPeriodStart();
  if (_ps > state.dayStart) {
    state.costToday = 0;
    state.dayStart = _ps;
  }
}

// ── Main gate ───────────────────────────────────────────────────────────────
/**
 * @param {string} agentId
 * @returns {{ allowed: boolean, reason?: string, detail?: string, retryAfterMs?: number }}
 */
function checkRateLimit(agentId) {
  const state = getState(agentId);
  const now = Date.now();

  pruneOldTasks(state);
  resetHourlyCostIfNeeded(state);

  // 1. Hourly hard limit
  if (state.tasksThisHour.length >= CONFIG.HOURLY_LIMIT) {
    const oldest = state.tasksThisHour[0];
    const retryAfterMs = oldest + 3600000 - now;
    const result = {
      allowed: false,
      reason: 'hourly_limit',
      detail: `${agentId}: ${state.tasksThisHour.length}/${CONFIG.HOURLY_LIMIT} tasks/hour`,
      retryAfterMs,
    };
    logRateLimitEvent(agentId, result);
    return maybeEnforce(result);
  }

  // 2. Burst detection
  const recent = state.tasksThisHour.slice(-CONFIG.BURST_COUNT);
  if (recent.length === CONFIG.BURST_COUNT) {
    const span = recent[recent.length - 1] - recent[0];
    if (span < CONFIG.BURST_WINDOW_MS) {
      const retryAfterMs = CONFIG.BURST_WINDOW_MS - span;
      const result = {
        allowed: false,
        reason: 'burst_limit',
        detail: `${agentId}: ${CONFIG.BURST_COUNT} tasks in ${span}ms (<${CONFIG.BURST_WINDOW_MS}ms)`,
        retryAfterMs,
      };
      logRateLimitEvent(agentId, result);
      return maybeEnforce(result);
    }
  }

  // 3. Failure cooldown
  if (state.consecutiveFailures >= 2 && state.lastTaskTime) {
    const cooldownMs = state.consecutiveFailures >= 4
      ? CONFIG.COOLDOWN_4_FAIL_MS
      : CONFIG.COOLDOWN_2_FAIL_MS;
    const elapsed = now - state.lastTaskTime;
    if (elapsed < cooldownMs) {
      const result = {
        allowed: false,
        reason: 'failure_cooldown',
        detail: `${agentId}: ${state.consecutiveFailures} consecutive failures, cooldown ${Math.round((cooldownMs - elapsed) / 1000)}s remaining`,
        retryAfterMs: cooldownMs - elapsed,
      };
      logRateLimitEvent(agentId, result);
      return maybeEnforce(result);
    }
  }

  // 4. Budget cap enforcement moved to fanout-executor.js (CK-2234-B tiered caps)

  return { allowed: true };
}

// ── Record outcome (call after task execution) ──────────────────────────────
/**
 * @param {string} agentId
 * @param {{ success: boolean, cost_usd?: number }} outcome
 * @returns {{ alerts: string[] }} — any cost alerts that fired
 */
function recordTaskOutcome(agentId, outcome) {
  const state = getState(agentId);
  const now = Date.now();
  const alerts = [];

  // Track task timestamp
  state.tasksThisHour.push(now);
  state.lastTaskTime = now;

  // Track success/failure
  if (outcome.success) {
    state.consecutiveFailures = 0;
  } else {
    state.consecutiveFailures++;
    if (state.consecutiveFailures >= CONFIG.ESCALATION_THRESHOLD) {
      alerts.push(`ESCALATE: ${agentId} hit ${state.consecutiveFailures} consecutive failures`);
      console.error(`[CK-512] [ESCALATE] ${agentId}: ${state.consecutiveFailures} consecutive failures — alert #openclaw-alerts`);
    }
  }

  // Track cost
  if (outcome.cost_usd && outcome.cost_usd > 0) {
    resetHourlyCostIfNeeded(state);
    state.costThisHour += outcome.cost_usd;
    state.costToday += outcome.cost_usd;

    if (state.costThisHour > CONFIG.COST_HOURLY_ALERT) {
      alerts.push(`COST_HOURLY: ${agentId} at $${state.costThisHour.toFixed(2)}/hr (limit $${CONFIG.COST_HOURLY_ALERT})`);
      console.warn(`[CK-512] [COST] ${agentId}: $${state.costThisHour.toFixed(2)}/hr exceeds $${CONFIG.COST_HOURLY_ALERT} threshold`);
    }
    if (state.costToday > CONFIG.COST_DAILY_ALERT) {
      alerts.push(`COST_DAILY: ${agentId} at $${state.costToday.toFixed(2)}/day (limit $${CONFIG.COST_DAILY_ALERT})`);
      console.warn(`[CK-512] [COST] ${agentId}: $${state.costToday.toFixed(2)}/day exceeds $${CONFIG.COST_DAILY_ALERT} threshold`);
    }
  }

  return { alerts };
}

// ── Observability ───────────────────────────────────────────────────────────
/**
 * Get current rate limit status for all agents (for monitoring/n8n).
 * @returns {Object} agentId → { tasksThisHour, consecutiveFailures, costThisHour, costToday, nextResetMs }
 */
function getFleetStatus() {
  const status = {};
  for (const [agentId, state] of agentState) {
    pruneOldTasks(state);
    resetHourlyCostIfNeeded(state);
    status[agentId] = {
      tasksThisHour: state.tasksThisHour.length,
      consecutiveFailures: state.consecutiveFailures,
      costThisHour: parseFloat(state.costThisHour.toFixed(4)),
      costToday: parseFloat(state.costToday.toFixed(4)),
      nextResetMs: msUntilNextHktNoon(),
    };
  }
  return status;
}

/** Reset a specific agent's rate limit state (for admin/testing). */
function resetAgent(agentId) {
  agentState.delete(agentId);
  console.log(`[CK-512] Rate limit state reset for ${agentId}`);
}

// ── Internal helpers ────────────────────────────────────────────────────────
function logRateLimitEvent(agentId, result) {
  const level = CONFIG.DRY_RUN ? 'warn' : 'error';
  console[level](`[CK-512] [${result.reason}] ${result.detail} ${CONFIG.DRY_RUN ? '(DRY_RUN — not enforced)' : ''}`);
}

function maybeEnforce(result) {
  if (CONFIG.DRY_RUN) {
    return { allowed: true, dry_run_would_deny: result.reason, detail: result.detail };
  }
  return result;
}

module.exports = {
  checkRateLimit,
  recordTaskOutcome,
  getFleetStatus,
  resetAgent,
  CONFIG,    // Exposed for tests
  hktDayKey,
  hktNoonPeriodStart,
  msUntilNextHktNoon,
};
