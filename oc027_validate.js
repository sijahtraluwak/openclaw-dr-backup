'use strict';
// OC-027 validation test script
// Runs on droplet to verify all 6 test cases

const path = require('path');
process.chdir('/opt/agent-router');
require('dotenv').config({ path: '/opt/agent-router/.env' });

const Anthropic = require('@anthropic-ai/sdk');
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Minimal stubs for the factory
const FANOUT_CONFIG = {
  disabled: false, maxChildren: 10, maxCostUsd: 5, maxConcurrency: 3,
  perChildTimeoutMs: 30000
};
function calculateCostUsd(usage, model) { return 0.001; }
function ledgerRecord() {}
function getLedgerForAgent(id) { return { total_cost_usd: 0, request_count: 0 }; }

const createFanoutExecutor = require('./fanout-executor');
const { maybeSummariseToolResult } = createFanoutExecutor({
  client, FANOUT_CONFIG, calculateCostUsd, ledgerRecord, getLedgerForAgent
});

const LARGE = 'The quick brown fox jumped over the lazy dog. '.repeat(50); // ~2250 chars
const SHORT = 'OK result';                                                   // 9 chars
const JSON_OBJ = JSON.stringify({ id: 'task-123', status: 'done', count: 5 }); // valid JSON

async function run() {
  let pass = 0, fail = 0;

  function check(name, condition, detail) {
    if (condition) {
      console.log(`  PASS [${name}]: ${detail}`);
      pass++;
    } else {
      console.error(`  FAIL [${name}]: ${detail}`);
      fail++;
    }
  }

  // ── Test 1: Large web_search result (>800 chars) → should summarise ────────
  console.log('\n=== Test 1: Large web_search result ===');
  try {
    const r1 = await maybeSummariseToolResult(LARGE, 'web_search', { agent: 'testvalidate' });
    check('T1a', typeof r1 === 'object' && r1.compressed === true, 'compressed=true in result');
    check('T1b', r1.tool === 'web_search', 'tool field = web_search');
    check('T1c', !!r1.preserved_fields, 'preserved_fields present');
    check('T1d', !!r1.raw_result_ref, 'raw_result_ref present');
  } catch(e) { console.error('  ERROR T1:', e.message); fail++; }

  // ── Test 2: Large read_vault result → same ────────────────────────────────
  console.log('\n=== Test 2: Large read_vault result ===');
  try {
    const r2 = await maybeSummariseToolResult(LARGE, 'read_vault', { agent: 'testvalidate' });
    check('T2a', typeof r2 === 'object' && r2.compressed === true, 'compressed=true');
    check('T2b', r2.tool === 'read_vault', 'tool field = read_vault');
  } catch(e) { console.error('  ERROR T2:', e.message); fail++; }

  // ── Test 3: Short result (<800 chars) → passthrough ───────────────────────
  console.log('\n=== Test 3: Short result passthrough ===');
  const r3 = await maybeSummariseToolResult(SHORT, 'web_search', { agent: 'testvalidate' });
  check('T3', r3 === SHORT, 'returned unchanged short result');

  // ── Test 4: Valid JSON object → passthrough ───────────────────────────────
  console.log('\n=== Test 4: JSON passthrough ===');
  const r4 = await maybeSummariseToolResult(JSON_OBJ, 'web_search', { agent: 'testvalidate' });
  check('T4', r4 === JSON_OBJ, 'returned unchanged JSON result');

  // ── Test 5: Haiku failure → truncation fallback ───────────────────────────
  console.log('\n=== Test 5: Haiku failure → fallback ===');
  // Override model to invalid name to force failure
  process.env.TOOL_RESULT_SUMMARISATION_MODEL = 'claude-invalid-model-oc027-test';
  const { maybeSummariseToolResult: mstBad } = createFanoutExecutor({
    client, FANOUT_CONFIG, calculateCostUsd, ledgerRecord, getLedgerForAgent
  });
  try {
    const r5 = await mstBad(LARGE, 'web_search', { agent: 'testvalidate' });
    check('T5a', typeof r5 === 'string', 'fallback returns string');
    check('T5b', r5.includes('[truncated]'), 'result contains [truncated]');
  } catch(e) { console.error('  ERROR T5:', e.message); fail++; }
  delete process.env.TOOL_RESULT_SUMMARISATION_MODEL; // reset

  // ── Test 6: ENABLED=false → complete bypass ───────────────────────────────
  console.log('\n=== Test 6: ENABLED=false bypass ===');
  process.env.TOOL_RESULT_SUMMARISATION_ENABLED = 'false';
  const { maybeSummariseToolResult: mstOff } = createFanoutExecutor({
    client, FANOUT_CONFIG, calculateCostUsd, ledgerRecord, getLedgerForAgent
  });
  const r6 = await mstOff(LARGE, 'web_search', { agent: 'testvalidate' });
  check('T6', r6 === LARGE, 'ENABLED=false returns raw result unchanged');
  delete process.env.TOOL_RESULT_SUMMARISATION_ENABLED;

  // ── Check raw log file was created ───────────────────────────────────────
  console.log('\n=== Check: raw log file exists ===');
  const fs2 = require('fs');
  const logExists = fs2.existsSync('/opt/agent-router/logs/tool-result-raw.log');
  check('LOG', logExists, 'tool-result-raw.log exists');

  console.log(`\n=== RESULTS: ${pass} passed, ${fail} failed ===`);
  process.exit(fail > 0 ? 1 : 0);
}

run().catch(e => { console.error('FATAL:', e); process.exit(1); });
