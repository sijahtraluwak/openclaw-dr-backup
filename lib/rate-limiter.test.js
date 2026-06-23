// CK-512: Rate limiter test suite
'use strict';

const RateLimiter = require('./rate-limiter');
const { RATE_LIMIT_CONFIG } = RateLimiter;

let passed = 0;
let failed = 0;

function assert(condition, name) {
  if (condition) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.error(`  ❌ ${name}`); }
}

function setup() { RateLimiter._resetForTest(); }

// Test 1: Allow tasks within limits
setup();
console.log('Test 1: Tasks within limits are allowed');
const r1 = RateLimiter.checkRateLimit('agent-a');
assert(r1.allowed === true, 'First task allowed');
assert(r1.reason === 'WITHIN_LIMITS', 'Reason is WITHIN_LIMITS');

// Test 2: Hourly hard limit (20 tasks/hr)
setup();
console.log('Test 2: 20 tasks/hr hard limit');
for (let i = 0; i < 20; i++) {
  RateLimiter.recordTaskStart('agent-b');
  RateLimiter.recordTaskSuccess('agent-b', 0);
}
const r2 = RateLimiter.checkRateLimit('agent-b');
assert(r2.allowed === false, 'Task 21 blocked');
assert(r2.reason === 'HOURLY_LIMIT', 'Reason is HOURLY_LIMIT');
assert(r2.waitMs > 0, 'waitMs is positive');

// Test 3: Burst limit (5 consecutive without 1-min pause)
setup();
console.log('Test 3: Burst limit of 5 consecutive');
for (let i = 0; i < 5; i++) {
  RateLimiter.checkRateLimit('agent-c');
  RateLimiter.recordTaskStart('agent-c');
}
const r3 = RateLimiter.checkRateLimit('agent-c');
assert(r3.allowed === false, 'Task 6 in burst blocked');
assert(r3.reason === 'BURST_LIMIT', 'Reason is BURST_LIMIT');

// Test 4: Failure cooldown at 2 failures
setup();
console.log('Test 4: 2 failures → 2-min cooldown');
RateLimiter.recordTaskFailure('agent-d', 0);
RateLimiter.recordTaskFailure('agent-d', 0);
const r4 = RateLimiter.checkRateLimit('agent-d');
assert(r4.allowed === false, 'Blocked after 2 failures');
assert(r4.reason === 'COOLDOWN', 'Reason is COOLDOWN');
assert(r4.waitMs <= RATE_LIMIT_CONFIG.FAILURE_COOLDOWN_SHORT, 'Wait <= 2 min');

// Test 5: Failure cooldown at 4 failures
setup();
console.log('Test 5: 4 failures → 10-min cooldown');
for (let i = 0; i < 4; i++) RateLimiter.recordTaskFailure('agent-e', 0);
const r5 = RateLimiter.checkRateLimit('agent-e');
assert(r5.allowed === false, 'Blocked after 4 failures');
const st5 = RateLimiter.getAgentState('agent-e');
assert(st5.cooldownUntil > Date.now(), 'Cooldown set in future');

// Test 6: 6 failures triggers escalation
setup();
console.log('Test 6: 6 failures → escalation (logged)');
for (let i = 0; i < 6; i++) RateLimiter.recordTaskFailure('agent-f', 0);
const st6 = RateLimiter.getAgentState('agent-f');
assert(st6.consecutiveFailures === 6, 'Failure count is 6');
assert(st6.lastEscalationTs > 0, 'Escalation timestamp set');
assert(st6.cooldownUntil > Date.now(), 'Cooldown applied');

// Test 7: Success resets failure count
setup();
console.log('Test 7: Success resets consecutive failures');
RateLimiter.recordTaskFailure('agent-g', 0);
RateLimiter.recordTaskFailure('agent-g', 0);
const stBefore = RateLimiter.getAgentState('agent-g');
assert(stBefore.consecutiveFailures === 2, 'Failures at 2 before success');
// Manually clear cooldown to simulate time passing
stBefore.cooldownUntil = 0;
RateLimiter.recordTaskSuccess('agent-g', 0);
const stAfter = RateLimiter.getAgentState('agent-g');
assert(stAfter.consecutiveFailures === 0, 'Failures reset to 0 after success');

// Test 8: Cost tracking accumulates
setup();
console.log('Test 8: Cost tracking');
RateLimiter.recordTaskSuccess('agent-h', 10);
RateLimiter.recordTaskSuccess('agent-h', 15);
RateLimiter.recordTaskFailure('agent-h', 5);
const st8 = RateLimiter.getAgentState('agent-h');
assert(st8.costHourly.total === 30, 'Hourly cost = $30');
assert(st8.costDaily.total === 30, 'Daily cost = $30');

// Test 9: Cost warning returned when threshold exceeded
setup();
console.log('Test 9: Cost warnings at threshold');
RateLimiter.recordTaskSuccess('agent-i', 55);
const r9 = RateLimiter.checkRateLimit('agent-i');
assert(r9.allowed === true, 'Still allowed (cost warns but does not block)');
assert(r9.costWarnings && r9.costWarnings.length > 0, 'Cost warning returned');

// Test 10: Agent isolation
setup();
console.log('Test 10: Agent state isolation');
RateLimiter.recordTaskFailure('agent-j', 0);
RateLimiter.recordTaskFailure('agent-j', 0);
const rJ = RateLimiter.checkRateLimit('agent-j');
const rK = RateLimiter.checkRateLimit('agent-k');
assert(rJ.allowed === false, 'agent-j blocked');
assert(rK.allowed === true, 'agent-k unaffected');

console.log(`\n${passed}/${passed + failed} tests passed`);
if (failed > 0) process.exit(1);
