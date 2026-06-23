/**
 * CK-512: Rate Limiter Tests
 * Run: node rateLimiter.test.js
 */

// Override env before require
process.env.CK512_DRY_RUN = 'false';

const { checkRateLimit, recordTaskOutcome, getFleetStatus, resetAgent, CONFIG } = require('./rateLimiter');

let passed = 0;
let failed = 0;

function assert(condition, label) {
  if (condition) {
    console.log(`  PASS: ${label}`);
    passed++;
  } else {
    console.error(`  FAIL: ${label}`);
    failed++;
  }
}

// ── Test 1: Fresh agent is allowed ──────────────────────────────────────────
console.log('\nTest 1: Fresh agent allowed');
resetAgent('test-agent-1');
const r1 = checkRateLimit('test-agent-1');
assert(r1.allowed === true, 'Fresh agent should be allowed');

// ── Test 2: Hourly limit enforcement ────────────────────────────────────────
console.log('\nTest 2: Hourly limit at 20 tasks');
resetAgent('test-agent-2');
for (let i = 0; i < 20; i++) {
  recordTaskOutcome('test-agent-2', { success: true });
}
const r2 = checkRateLimit('test-agent-2');
assert(r2.allowed === false, 'Should be denied at 20 tasks');
assert(r2.reason === 'hourly_limit', 'Reason should be hourly_limit');

// ── Test 3: Burst detection ─────────────────────────────────────────────────
console.log('\nTest 3: Burst detection (5 tasks in <60s)');
resetAgent('test-agent-3');
// Simulate 5 rapid tasks by directly manipulating state via recordTaskOutcome
for (let i = 0; i < 5; i++) {
  recordTaskOutcome('test-agent-3', { success: true });
}
const r3 = checkRateLimit('test-agent-3');
assert(r3.allowed === false, 'Should be denied for burst');
assert(r3.reason === 'burst_limit', 'Reason should be burst_limit');

// ── Test 4: Failure cooldown (2 failures → 2min cooldown) ──────────────────
console.log('\nTest 4: Failure cooldown after 2 consecutive failures');
resetAgent('test-agent-4');
recordTaskOutcome('test-agent-4', { success: false });
recordTaskOutcome('test-agent-4', { success: false });
const r4 = checkRateLimit('test-agent-4');
assert(r4.allowed === false, 'Should be denied during cooldown');
assert(r4.reason === 'failure_cooldown', 'Reason should be failure_cooldown');

// ── Test 5: Success resets consecutive failures ─────────────────────────────
console.log('\nTest 5: Success resets failure counter');
resetAgent('test-agent-5');
recordTaskOutcome('test-agent-5', { success: false });
recordTaskOutcome('test-agent-5', { success: true }); // Should reset
recordTaskOutcome('test-agent-5', { success: false }); // Only 1 failure now
const r5 = checkRateLimit('test-agent-5');
// With only 1 failure + 3 tasks (below burst), should be allowed
assert(r5.allowed === true, 'Should be allowed — failures reset by success');

// ── Test 6: Cost tracking ───────────────────────────────────────────────────
console.log('\nTest 6: Cost tracking and alerts');
resetAgent('test-agent-6');
const outcome6 = recordTaskOutcome('test-agent-6', { success: true, cost_usd: 51 });
assert(outcome6.alerts.length > 0, 'Should fire cost alert at $51/hr');
assert(outcome6.alerts[0].includes('COST_HOURLY'), 'Alert should be hourly cost type');

// ── Test 7: Fleet status ────────────────────────────────────────────────────
console.log('\nTest 7: Fleet status reporting');
const status = getFleetStatus();
assert(typeof status === 'object', 'Fleet status should be an object');
assert(Object.keys(status).length > 0, 'Fleet status should have entries');

// ── Test 8: Escalation at 6 failures ────────────────────────────────────────
console.log('\nTest 8: Escalation at 6 consecutive failures');
resetAgent('test-agent-8');
let escalationFired = false;
for (let i = 0; i < 6; i++) {
  const out = recordTaskOutcome('test-agent-8', { success: false });
  if (out.alerts.some(a => a.includes('ESCALATE'))) escalationFired = true;
}
assert(escalationFired, 'Should fire escalation alert at 6 failures');

// ── Test 9: DRY_RUN mode ───────────────────────────────────────────────────
console.log('\nTest 9: DRY_RUN mode allows but warns');
resetAgent('test-agent-9');
CONFIG.DRY_RUN = true;
for (let i = 0; i < 20; i++) {
  recordTaskOutcome('test-agent-9', { success: true });
}
const r9 = checkRateLimit('test-agent-9');
assert(r9.allowed === true, 'DRY_RUN should allow');
assert(r9.dry_run_would_deny === 'hourly_limit', 'Should report what would have been denied');
CONFIG.DRY_RUN = false; // Reset

// ── Summary ─────────────────────────────────────────────────────────────────
console.log(`\n${'='.repeat(50)}`);
console.log(`CK-512 Rate Limiter Tests: ${passed} passed, ${failed} failed`);
console.log(`${'='.repeat(50)}`);
process.exit(failed > 0 ? 1 : 0);
