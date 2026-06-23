const assert = require('assert');
const transportContext = require('./src/ck623-transport-context');
const { slackTransportContextGetTool, validateCorrelationId } = require('./src/ck624-slack-transport-tool');

let passCount = 0;
let failCount = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✅ PASS: ${name}`);
    passCount++;
  } catch (err) {
    console.error(`❌ FAIL: ${name} — ${err.message}`);
    failCount++;
  }
}

// ─────────────────────────────────────────────────────────────────
// TEST 1: validateCorrelationId with valid format
// ─────────────────────────────────────────────────────────────────
test('validateCorrelationId accepts valid CK-623 format', () => {
  const result = validateCorrelationId('CK-623-1234567890-abc123');
  assert(result.valid === true, 'Should be valid');
});

// ─────────────────────────────────────────────────────────────────
// TEST 2: validateCorrelationId rejects invalid format
// ─────────────────────────────────────────────────────────────────
test('validateCorrelationId rejects invalid format', () => {
  const result = validateCorrelationId('INVALID-FORMAT');
  assert(result.valid === false, 'Should be invalid');
  assert(result.error, 'Should have error message');
});

// ─────────────────────────────────────────────────────────────────
// TEST 3: validateCorrelationId rejects empty string
// ─────────────────────────────────────────────────────────────────
test('validateCorrelationId rejects empty string', () => {
  const result = validateCorrelationId('');
  assert(result.valid === false, 'Empty string should be invalid');
});

// ─────────────────────────────────────────────────────────────────
// TEST 4: validateCorrelationId rejects null/undefined
// ─────────────────────────────────────────────────────────────────
test('validateCorrelationId rejects null and undefined', () => {
  const result1 = validateCorrelationId(null);
  assert(result1.valid === false, 'null should be invalid');
  
  const result2 = validateCorrelationId(undefined);
  assert(result2.valid === false, 'undefined should be invalid');
});

// ─────────────────────────────────────────────────────────────────
// ASYNC TESTS (run after sync tests)
// ─────────────────────────────────────────────────────────────────
async function runAsyncTests() {
  // TEST 5: slackTransportContextGetTool happy path
  try {
    // Create and store a context
    const payload = { user: 'U123', channel: 'C456', thread_ts: '1234567890.000100', team_id: 'T789' };
    const ctx = transportContext.extractTransportContext(payload, 'test-agent');
    transportContext.validateTransportContext(ctx);
    transportContext.storeContext(ctx);
    
    // Retrieve via tool
    const result = await slackTransportContextGetTool({ correlation_id: ctx.correlation_id });
    
    assert(result.status === 'ok', `Expected status 'ok', got '${result.status}'`);
    assert(result.context, 'Should have context field');
    assert(result.context.channel === 'C456', 'Channel should match');
    assert(result.context.user === 'U123', 'User should match');
    assert(result.context.thread_ts === '1234567890.000100', 'thread_ts should match');
    assert(result.context.team_id === 'T789', 'team_id should match');
    assert(result.context.agent_id === 'test-agent', 'agent_id should match');
    console.log('✅ PASS: slackTransportContextGetTool retrieves stored context');
    passCount++;
  } catch (err) {
    console.error(`❌ FAIL: slackTransportContextGetTool retrieves stored context — ${err.message}`);
    failCount++;
  }

  // TEST 6: slackTransportContextGetTool not_found for unknown id
  try {
    const result = await slackTransportContextGetTool({ correlation_id: 'CK-623-9999999999-unknown' });
    assert(result.status === 'not_found', `Expected status 'not_found', got '${result.status}'`);
    assert(result.message, 'Should have error message');
    console.log('✅ PASS: slackTransportContextGetTool returns not_found for unknown id');
    passCount++;
  } catch (err) {
    console.error(`❌ FAIL: slackTransportContextGetTool returns not_found — ${err.message}`);
    failCount++;
  }

  // TEST 7: slackTransportContextGetTool error for missing correlation_id
  try {
    const result = await slackTransportContextGetTool({});
    assert(result.status === 'error', `Expected status 'error', got '${result.status}'`);
    assert(result.message, 'Should have error message');
    console.log('✅ PASS: slackTransportContextGetTool returns error for missing correlation_id');
    passCount++;
  } catch (err) {
    console.error(`❌ FAIL: missing correlation_id — ${err.message}`);
    failCount++;
  }

  // TEST 8: slackTransportContextGetTool error for invalid correlation_id
  try {
    const result = await slackTransportContextGetTool({ correlation_id: 'INVALID-FORMAT' });
    assert(result.status === 'error', `Expected status 'error', got '${result.status}'`);
    assert(result.message.includes('Invalid correlation_id format'), 'Should mention format error');
    console.log('✅ PASS: slackTransportContextGetTool returns error for invalid format');
    passCount++;
  } catch (err) {
    console.error(`❌ FAIL: invalid format — ${err.message}`);
    failCount++;
  }

  // TEST 9: slackTransportContextGetTool error for non-object input
  try {
    const result = await slackTransportContextGetTool(null);
    assert(result.status === 'error', `Expected status 'error', got '${result.status}'`);
    assert(result.message, 'Should have error message');
    console.log('✅ PASS: slackTransportContextGetTool handles non-object input');
    passCount++;
  } catch (err) {
    console.error(`❌ FAIL: non-object input — ${err.message}`);
    failCount++;
  }

  // TEST 10: slackTransportContextGetTool context sanitization
  try {
    const payload = { 
      user: 'U111', 
      channel: 'C222', 
      thread_ts: null,
      team_id: 'T333'
    };
    const ctx = transportContext.extractTransportContext(payload, 'test-agent-2');
    transportContext.validateTransportContext(ctx);
    transportContext.storeContext(ctx);
    
    const result = await slackTransportContextGetTool({ correlation_id: ctx.correlation_id });
    assert(result.status === 'ok');
    const { context } = result;
    assert(Object.keys(context).length === 5, `Should have exactly 5 fields, got ${Object.keys(context).length}`);
    assert(context.channel === 'C222');
    assert(context.user === 'U111');
    assert(context.thread_ts === null);
    assert(context.team_id === 'T333');
    assert(context.agent_id === 'test-agent-2');
    assert(!context.correlation_id, 'Should not include correlation_id');
    assert(!context.extracted_at, 'Should not include extracted_at');
    assert(!context.slack_metadata, 'Should not include slack_metadata');
    console.log('✅ PASS: slackTransportContextGetTool sanitizes context response');
    passCount++;
  } catch (err) {
    console.error(`❌ FAIL: sanitization — ${err.message}`);
    failCount++;
  }

  // TEST 11: Integration - full workflow
  try {
    const payload = { user: 'U555', channel: 'C666', thread_ts: '9876543210.000500', team_id: 'T777' };
    const result = transportContext.processTransportContext(payload, 'integration-agent');
    assert(result.success === true, 'CK-623 processTransportContext should succeed');
    const correlationId = result.context.correlation_id;
    
    const toolResult = await slackTransportContextGetTool({ correlation_id: correlationId });
    assert(toolResult.status === 'ok', 'CK-624 tool should return ok');
    assert(toolResult.context.channel === 'C666', 'Channel should match through workflow');
    assert(toolResult.context.user === 'U555', 'User should match through workflow');
    console.log('✅ PASS: Full CK-623 to CK-624 workflow');
    passCount++;
  } catch (err) {
    console.error(`❌ FAIL: Full workflow — ${err.message}`);
    failCount++;
  }
}

// ─────────────────────────────────────────────────────────────────
// Main execution
// ─────────────────────────────────────────────────────────────────
(async () => {
  await runAsyncTests();
  
  console.log('\n' + '='.repeat(60));
  console.log(`RESULTS: ${passCount} passed, ${failCount} failed`);
  console.log('='.repeat(60));

  if (failCount > 0) {
    process.exit(1);
  }
})();
