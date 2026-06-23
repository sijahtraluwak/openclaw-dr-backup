// CK-512: Task executor with rate limiting integration
'use strict';

const DependencyResolver = require('./dependency-resolver');
const RateLimiter = require('./rate-limiter');
const resolver = new DependencyResolver();

async function executeTask(task, agentId) {
  // PREFLIGHT: Check rate limit (uses real per-agent state)
  if (agentId) {
    const rateLimitCheck = RateLimiter.checkRateLimit(agentId);
    if (!rateLimitCheck.allowed) {
      console.log(`[PREFLIGHT] Rate limit: ${agentId} blocked — ${rateLimitCheck.reason}, wait ${rateLimitCheck.waitMs}ms`);
      return { status: 'RATE_LIMITED', reason: rateLimitCheck.reason, waitMs: rateLimitCheck.waitMs };
    }
    if (rateLimitCheck.costWarnings) {
      console.warn(`[PREFLIGHT] Cost warning for ${agentId}: ${rateLimitCheck.costWarnings.join(', ')}`);
    }
    // Record task start for hourly/burst tracking
    RateLimiter.recordTaskStart(agentId);
  }

  // PREFLIGHT: Check blocking status
  if (task.Blocking_Status === 'Blocked') {
    console.log(`[PREFLIGHT] Task ${task.id} is BLOCKED — skipping execution`);
    return { status: 'BLOCKED', reason: 'Dependencies not met' };
  }

  if (task.Status === 'Done') {
    console.log(`[PREFLIGHT] Task ${task.id} already DONE`);
    return { status: 'ALREADY_DONE' };
  }

  console.log(`[PREFLIGHT] Task ${task.id} is READY — proceeding`);
  return { status: 'READY', proceed: true };
}

function reportTaskResult(agentId, success, costUsd) {
  if (!agentId) return;
  if (success) {
    RateLimiter.recordTaskSuccess(agentId, costUsd || 0);
  } else {
    RateLimiter.recordTaskFailure(agentId, costUsd || 0);
  }
}

module.exports = { executeTask, reportTaskResult };
