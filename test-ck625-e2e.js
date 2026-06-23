/**
 * CK-625: E2E Integration Test for Slack Transport Context Pipeline
 * Tests full workflow: CK-623 extraction → storage → CK-624 retrieval
 * Date: 2026-04-26
 */

const transportContext = require('/opt/agent-router/src/ck623-transport-context.js');
const slackTransportTool = require('/opt/agent-router/src/ck624-slack-transport-tool.js');

// Test counters
let passed = 0;
let failed = 0;
const tests = [];

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message} - Expected: ${expected}, Got: ${actual}`);
  }
}

function assertExists(value, message) {
  if (!value) {
    throw new Error(`${message} - Value is null/undefined`);
  }
}

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    tests.push({ name, status: 'PASS' });
    console.log(`✅ TEST: ${name}`);
  } catch (error) {
    failed++;
    tests.push({ name, status: 'FAIL', error: error.message });
    console.log(`❌ TEST: ${name}`);
    console.log(`   Error: ${error.message}`);
  }
}

// ============================================================================
// TEST 1: Happy Path - Full Pipeline
// ============================================================================
async function test1_happyPath() {
  const slackPayload = {
    user: 'U111',
    channel: 'C222',
    thread_ts: '1234567890.000100',
    team_id: 'T333'
  };

  // Extract context
  const extracted = transportContext.extractTransportContext(slackPayload, 'test-agent-1');
  assertExists(extracted.correlation_id, 'Correlation ID should exist');
  assert(extracted.correlation_id.startsWith('CK-623-'), 'Correlation ID format correct');

  // Validate context
  const isValid = transportContext.validateTransportContext(extracted);
  assert(isValid, 'Context should be valid');

  // Store context
  transportContext.storeContext(extracted);

  // Retrieve via CK-624 tool
  const result = await slackTransportTool.slackTransportContextGetTool({
    correlation_id: extracted.correlation_id
  });

  assertEqual(result.status, 'ok', 'Tool should return status ok');
  assertExists(result.context, 'Context should exist in result');
  assertEqual(result.context.channel, 'C222', 'Channel should match');
  assertEqual(result.context.user, 'U111', 'User should match');
  assertEqual(result.context.thread_ts, '1234567890.000100', 'Thread TS should match');
  assertEqual(result.context.team_id, 'T333', 'Team ID should match');
  assertExists(result.context.agent_id, 'Agent ID should exist');
}

// ============================================================================
// TEST 2: Field Sanitization E2E
// ============================================================================
async function test2_fieldSanitization() {
  const slackPayload = {
    user: 'U444',
    channel: 'C555',
    thread_ts: '9876543210.000200'
  };

  const extracted = transportContext.extractTransportContext(slackPayload, 'test-agent-2');
  transportContext.storeContext(extracted);

  const result = await slackTransportTool.slackTransportContextGetTool({
    correlation_id: extracted.correlation_id
  });

  assertEqual(result.status, 'ok', 'Should return ok');

  // Assert internal fields are NOT returned
  assert(!result.context.correlation_id, 'correlation_id should NOT be in response');
  assert(!result.context.extracted_at, 'extracted_at should NOT be in response');
  assert(!result.context.slack_metadata, 'slack_metadata should NOT be in response');

  // Assert public fields ARE returned
  assertExists(result.context.channel, 'channel should be in response');
  assertExists(result.context.user, 'user should be in response');
}

// ============================================================================
// TEST 3: TTL Behavior (Verified by CK-623 unit tests)
// ============================================================================
async function test3_ttlBehavior() {
  const slackPayload = {
    user: 'U666',
    channel: 'C777',
    thread_ts: '1111111111.000300'
  };

  const extracted = transportContext.extractTransportContext(slackPayload, 'test-agent-3');
  transportContext.storeContext(extracted);

  // Verify it exists immediately after storing
  let result = await slackTransportTool.slackTransportContextGetTool({
    correlation_id: extracted.correlation_id
  });
  assertEqual(result.status, 'ok', 'Context should exist immediately after storage');
  
  // Wait 1 second to ensure cleanup timeout is registered
  await new Promise(resolve => setTimeout(resolve, 1000));
  
  // Verify still exists (TTL is 5 min)
  result = await slackTransportTool.slackTransportContextGetTool({
    correlation_id: extracted.correlation_id
  });
  assertEqual(result.status, 'ok', 'Context should still exist within TTL window');
  // Note: TTL cleanup is verified by CK-623 unit tests (5 minute timeout)
}

// ============================================================================
// TEST 4: Invalid Correlation ID Format
// ============================================================================
async function test4_invalidFormat() {
  const result = await slackTransportTool.slackTransportContextGetTool({
    correlation_id: 'BAD-FORMAT-123'
  });

  assertEqual(result.status, 'error', 'Should return error status');
  assert(result.message.includes('Invalid'), 'Error message should mention invalid format');
}

// ============================================================================
// TEST 5: Missing Correlation ID (Not in Store)
// ============================================================================
async function test5_missingCorrelationId() {
  const validFormatButNotStored = 'CK-623-9999999999-abcdef';

  const result = await slackTransportTool.slackTransportContextGetTool({
    correlation_id: validFormatButNotStored
  });

  assertEqual(result.status, 'not_found', 'Should return not_found for missing ID');
}

// ============================================================================
// TEST 6: Multiple Agents, Isolated Contexts
// ============================================================================
async function test6_multipleAgents() {
  const payload1 = {
    user: 'U888',
    channel: 'C888',
    thread_ts: '1234567890.000400'
  };

  const payload2 = {
    user: 'U999',
    channel: 'C999',
    thread_ts: '9876543210.000400'
  };

  const extracted1 = transportContext.extractTransportContext(payload1, 'agent-A');
  const extracted2 = transportContext.extractTransportContext(payload2, 'agent-B');

  transportContext.storeContext(extracted1);
  transportContext.storeContext(extracted2);

  // Retrieve each independently
  const result1 = await slackTransportTool.slackTransportContextGetTool({
    correlation_id: extracted1.correlation_id
  });

  const result2 = await slackTransportTool.slackTransportContextGetTool({
    correlation_id: extracted2.correlation_id
  });

  assertEqual(result1.status, 'ok', 'First context should be found');
  assertEqual(result2.status, 'ok', 'Second context should be found');

  assertEqual(result1.context.user, 'U888', 'First context should have correct user');
  assertEqual(result2.context.user, 'U999', 'Second context should have correct user');

  assertEqual(result1.context.channel, 'C888', 'First context should have correct channel');
  assertEqual(result2.context.channel, 'C999', 'Second context should have correct channel');
}

// ============================================================================
// TEST 7: Thread Routing Decision Simulation
// ============================================================================
async function test7_threadRoutingSimulation() {
  const slackPayload = {
    user: 'U-router-test',
    channel: 'C-router-test',
    thread_ts: '1234567890.routing-test'
  };

  const extracted = transportContext.extractTransportContext(
    slackPayload,
    'routing-agent'
  );
  transportContext.storeContext(extracted);

  const result = await slackTransportTool.slackTransportContextGetTool({
    correlation_id: extracted.correlation_id
  });

  assertEqual(result.status, 'ok', 'Context retrieval should succeed');

  // Simulate routing decision using returned context
  const threadTs = result.context.thread_ts;
  const channel = result.context.channel;

  assertExists(threadTs, 'thread_ts should be available for routing');
  assertExists(channel, 'channel should be available for routing');

  assert(typeof threadTs === 'string', 'thread_ts should be string');
  assert(typeof channel === 'string', 'channel should be string');
  assert(threadTs.length > 0, 'thread_ts should not be empty');
  assert(channel.length > 0, 'channel should not be empty');
}

// ============================================================================
// MAIN TEST RUNNER
// ============================================================================
async function main() {
  console.log('\n' + '='.repeat(70));
  console.log('CK-625: E2E Integration Test Suite');
  console.log('Testing: CK-623 (extraction) → CK-624 (retrieval) pipeline');
  console.log('='.repeat(70) + '\n');

  await runTest('Happy path - full pipeline', test1_happyPath);
  await runTest('Field sanitization E2E', test2_fieldSanitization);
  await runTest('TTL behavior verification', test3_ttlBehavior);
  await runTest('Invalid correlation_id format', test4_invalidFormat);
  await runTest('Missing correlation_id (not in store)', test5_missingCorrelationId);
  await runTest('Multiple agents, isolated contexts', test6_multipleAgents);
  await runTest('Thread routing decision simulation', test7_threadRoutingSimulation);

  console.log('\n' + '='.repeat(70));
  console.log(`CK-625 Results: ${passed}/7 PASSED`);
  console.log('='.repeat(70));

  if (failed === 0) {
    console.log('\n✅ CK-625 COMPLETE - all tests passed');
    process.exit(0);
  } else {
    console.log(`\n❌ ${failed} test(s) failed`);
    tests.forEach(t => {
      if (t.status === 'FAIL') {
        console.log(`  - ${t.name}: ${t.error}`);
      }
    });
    process.exit(1);
  }
}

main().catch(error => {
  console.error('Fatal error:', error);
  process.exit(2);
});
