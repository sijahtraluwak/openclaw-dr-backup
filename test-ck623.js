const assert = require('assert');
const transportContext = require('./src/ck623-transport-context');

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
// TEST 1: generateCorrelationId format
// ─────────────────────────────────────────────────────────────────
test('generateCorrelationId returns CK-623-<ts>-<rand> format', () => {
  const id = transportContext.generateCorrelationId();
  assert(/^CK-623-\d+-[a-z0-9]+$/.test(id), `Invalid format: ${id}`);
});

// ─────────────────────────────────────────────────────────────────
// TEST 2: extractTransportContext minimal payload
// ─────────────────────────────────────────────────────────────────
test('extractTransportContext with minimal payload', () => {
  const payload = { user: 'U123' };
  const ctx = transportContext.extractTransportContext(payload, 'test-agent');
  assert(ctx.correlation_id, 'Missing correlation_id');
  assert(ctx.agent_id === 'test-agent', 'Wrong agent_id');
  assert(ctx.user === 'U123', 'Wrong user');
  assert(ctx.channel === null, 'Channel should be null');
});

// ─────────────────────────────────────────────────────────────────
// TEST 3: extractTransportContext full payload
// ─────────────────────────────────────────────────────────────────
test('extractTransportContext with full Slack payload', () => {
  const payload = {
    user: 'U456',
    channel: 'C789',
    thread_ts: '1234567890.000100',
    message_ts: '1234567890.000200',
    team_id: 'T123',
    strictReplyOnly: true,
    history: [{role: 'user', content: 'hello'}]
  };
  const ctx = transportContext.extractTransportContext(payload, 'slack-agent');
  assert(ctx.user === 'U456');
  assert(ctx.channel === 'C789');
  assert(ctx.thread_ts === '1234567890.000100');
  assert(ctx.slack_metadata.is_threaded === true);
  assert(ctx.slack_metadata.strict_reply_only === true);
});

// ─────────────────────────────────────────────────────────────────
// TEST 4: validateTransportContext valid context
// ─────────────────────────────────────────────────────────────────
test('validateTransportContext accepts valid context', () => {
  const payload = { user: 'U123' };
  const ctx = transportContext.extractTransportContext(payload, 'agent1');
  const result = transportContext.validateTransportContext(ctx);
  assert(result === true);
});

// ─────────────────────────────────────────────────────────────────
// TEST 5: validateTransportContext rejects missing correlation_id
// ─────────────────────────────────────────────────────────────────
test('validateTransportContext rejects missing correlation_id', () => {
  const badCtx = { agent_id: 'test', extracted_at: new Date().toISOString() };
  try {
    transportContext.validateTransportContext(badCtx);
    throw new Error('Should have thrown');
  } catch (err) {
    assert(err.message.includes('correlation_id'));
  }
});

// ─────────────────────────────────────────────────────────────────
// TEST 6: validateTransportContext rejects invalid correlation_id
// ─────────────────────────────────────────────────────────────────
test('validateTransportContext rejects invalid correlation_id format', () => {
  const badCtx = { 
    correlation_id: 'INVALID-FORMAT',
    agent_id: 'test', 
    extracted_at: new Date().toISOString() 
  };
  try {
    transportContext.validateTransportContext(badCtx);
    throw new Error('Should have thrown');
  } catch (err) {
    assert(err.message.includes('correlation_id'));
  }
});

// ─────────────────────────────────────────────────────────────────
// TEST 7: storeContext and getContext
// ─────────────────────────────────────────────────────────────────
test('storeContext saves and getContext retrieves', () => {
  const payload = { user: 'U789', channel: 'C999' };
  const ctx = transportContext.extractTransportContext(payload, 'store-test');
  transportContext.validateTransportContext(ctx);
  
  const key = transportContext.storeContext(ctx);
  assert(key === ctx.correlation_id);
  
  const retrieved = transportContext.getContext(key);
  assert(retrieved !== null, 'Context not found');
  assert(retrieved.user === 'U789');
});

// ─────────────────────────────────────────────────────────────────
// TEST 8: processTransportContext success
// ─────────────────────────────────────────────────────────────────
test('processTransportContext full workflow', () => {
  const payload = { user: 'U111', channel: 'C222' };
  const result = transportContext.processTransportContext(payload, 'workflow-test');
  
  assert(result.success === true, 'Should succeed');
  assert(result.context, 'Missing context');
  assert(result.context.correlation_id, 'Missing correlation_id');
  
  // Verify it's in the store
  const stored = transportContext.getContext(result.context.correlation_id);
  assert(stored !== null);
});

// ─────────────────────────────────────────────────────────────────
// TEST 9: processTransportContext with bad payload
// ─────────────────────────────────────────────────────────────────
test('processTransportContext handles invalid payload gracefully', () => {
  const result = transportContext.processTransportContext(null, 'bad-agent');
  assert(result.success === false, 'Should fail gracefully');
  assert(result.error, 'Should have error message');
});

// ─────────────────────────────────────────────────────────────────
// TEST 10: Context store size is bounded
// ─────────────────────────────────────────────────────────────────
test('Context store manages multiple entries', () => {
  const initialSize = transportContext.contextStore.size;
  
  const ctx1 = transportContext.extractTransportContext({user: 'U1'}, 'agent1');
  transportContext.storeContext(ctx1);
  
  const ctx2 = transportContext.extractTransportContext({user: 'U2'}, 'agent2');
  transportContext.storeContext(ctx2);
  
  assert(transportContext.contextStore.size > initialSize);
  assert(transportContext.getContext(ctx1.correlation_id) !== null);
  assert(transportContext.getContext(ctx2.correlation_id) !== null);
});

// ─────────────────────────────────────────────────────────────────
// Summary
// ─────────────────────────────────────────────────────────────────
console.log('\n' + '='.repeat(60));
console.log(`RESULTS: ${passCount} passed, ${failCount} failed`);
console.log('='.repeat(60));

if (failCount > 0) {
  process.exit(1);
}
