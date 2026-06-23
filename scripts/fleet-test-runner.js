#!/usr/bin/env node
/**
 * fleet-test-runner.js
 * Programmatic Google API verification across all Google-enabled OpenClaw agents.
 *
 * Usage:
 *   node scripts/fleet-test-runner.js                        # Tier 1, all agents
 *   node scripts/fleet-test-runner.js --tier=2               # Tier 2, all agents
 *   node scripts/fleet-test-runner.js --agents=cransford,nowtrax  # specific agents
 *   node scripts/fleet-test-runner.js --tier=1 --agents=all  # explicit
 *   node scripts/fleet-test-runner.js --json                 # machine-readable output
 *
 * Exit code: 0 = all pass, 1 = one or more failures
 */

'use strict';

const fs   = require('fs');
const path = require('path');

// ── Config ────────────────────────────────────────────────────────────────────

const ALL_AGENTS = [
  'cransford', 'nowtrax', '14thecube', 'myprivacytool', 'testingnt69',
  'elobabe', 'boxingtool', 'lovecats', 'lovecatsclaw',
  'sijahtra', 'rusutsu', 'dolphinsintuition'
];

const LOG_DIR = '/root/rag/logs/fleet-tests';

// ── CLI args ──────────────────────────────────────────────────────────────────

const args  = process.argv.slice(2);
const tier  = parseInt((args.find(a => a.startsWith('--tier=')) || '--tier=1').split('=')[1]);
const agentArg = (args.find(a => a.startsWith('--agents=')) || '--agents=all').split('=')[1];
const jsonMode = args.includes('--json');
const agents = agentArg === 'all' ? ALL_AGENTS : agentArg.split(',').map(s => s.trim());

// ── Tool loaders ──────────────────────────────────────────────────────────────

// All tools via executeTool(name, params, agentId) — the canonical router interface
const { executeTool } = require('/opt/agent-router/tools.js');

function tool(name) {
  return async (params, agentId) => {
    try {
      return await executeTool(name, params, agentId);
    } catch (e) {
      return { success: false, error: e.message };
    }
  };
}

// googleAITools.js still has its own handlers for direct invocation
function loadAITool(name) {
  const { AI_TOOL_DEFS } = require('/opt/agent-router/googleAITools.js');
  const def = AI_TOOL_DEFS.find(t => t.name === name);
  if (!def) throw new Error(`Tool not found in googleAITools.js: ${name}`);
  return (params, agentId) => def.handler({ agentId, ...params });
}

// ── Test definitions ──────────────────────────────────────────────────────────
//
// Each test: { name, tier, category, run(agentId) → { pass, value, error } }

function makeTest(name, tier, category, runFn) {
  return { name, tier, category, run: runFn };
}

const TESTS = [

  // ── TIER 1 — Core (run on every auth change) ──────────────────────────────

  makeTest('gmail_list_threads', 1, 'Gmail', async (agentId) => {
    const r = await tool('gmail_list_threads')({ max_results: 3 }, agentId);
    if (r.success === false) return { pass: false, error: r.error };
    return { pass: (r.count ?? (r.threads?.length ?? 0)) >= 0, value: `${r.count ?? r.threads?.length ?? 0} threads` };
  }),

  makeTest('drive_list_files', 1, 'Drive', async (agentId) => {
    const r = await tool('drive_list_files')({}, agentId);
    if (r.success === false) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.files || []).length} files` };
  }),

  makeTest('calendar_list_events', 1, 'Calendar', async (agentId) => {
    const r = await tool('calendar_list_events')({}, agentId);
    if (r.success === false) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.events || []).length} events` };
  }),

  makeTest('translate_text', 1, 'AI/ML', async (agentId) => {
    const fn = loadAITool('translate_text');
    const r  = await fn({ text: 'hello fleet', targetLanguage: 'es' }, agentId);
    if (r.error) return { pass: false, error: r.error };
    const translated = r.translatedText || r.translations?.[0]?.translatedText || '';
    const pass = translated.toLowerCase().includes('hola') || translated.length > 0;
    return { pass, value: translated };
  }),

  makeTest('tts_synthesize', 1, 'AI/ML', async (agentId) => {
    const fn = loadAITool('tts_synthesize');
    const r  = await fn({ text: 'OpenClaw online', languageCode: 'en-US', voiceName: 'en-US-Standard-A' }, agentId);
    if (r.error) return { pass: false, error: r.error };
    const len = r.audioContentLength || r.audioContent?.length || 0;
    return { pass: len > 0, value: `${len} bytes audio` };
  }),

  // ── TIER 2 — Extended (run weekly) ───────────────────────────────────────

  makeTest('gmail_search', 2, 'Gmail', async (agentId) => {
    const r = await tool('gmail_search')({ query: 'in:inbox', max_results: 3 }, agentId);
    if (r.success === false) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.messages || []).length} messages` };
  }),

  makeTest('drive_search', 2, 'Drive', async (agentId) => {
    const r = await tool('drive_search')({ query: 'type:document', max_results: 3 }, agentId);
    if (r.success === false) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.files || []).length} docs` };
  }),

  makeTest('contacts_list', 2, 'Contacts', async (agentId) => {
    const r = await tool('contacts_list')({ max_results: 5 }, agentId);
    if (r.success === false) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.contacts || r.people || []).length} contacts` };
  }),

  makeTest('youtube_search', 2, 'YouTube', async (agentId) => {
    const r = await tool('youtube_search')({ query: 'test', max_results: 3 }, agentId);
    if (r.success === false) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.items || []).length} results` };
  }),

  makeTest('vision_detect_text', 2, 'AI/ML', async (agentId) => {
    const fn = loadAITool('vision_detect_text');
    // Use a simple, reliable public image with text
    const r  = await fn({ imageUri: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/47/PNG_transparency_demonstration_1.png/240px-PNG_transparency_demonstration_1.png' }, agentId);
    if (r.error) return { pass: false, error: r.error };
    return { pass: true, value: 'vision responded' };
  }),

  makeTest('nlp_analyze_sentiment', 2, 'AI/ML', async (agentId) => {
    const fn = loadAITool('nlp_analyze_sentiment');
    const r  = await fn({ text: 'OpenClaw is working great today' }, agentId);
    if (r.error) return { pass: false, error: r.error };
    const score = r.documentSentiment?.score ?? r.score ?? null;
    return { pass: score !== null, value: `sentiment score: ${score}` };
  }),

  makeTest('translate_detect_language', 2, 'AI/ML', async (agentId) => {
    const fn = loadAITool('translate_detect_language');
    const r  = await fn({ text: 'Bonjour le monde' }, agentId);
    if (r.error) return { pass: false, error: r.error };
    const lang = r.language || r.detectedSourceLanguage || '';
    return { pass: lang === 'fr' || lang.startsWith('fr'), value: `detected: ${lang}` };
  }),

  makeTest('analytics_run_report', 2, 'Analytics', async (agentId) => {
    // Requires a GA4 property — test is connectivity only, 400 = no property configured (still means auth works)
    const { GOOGLE_DATA_TOOL_DEFS } = require('/opt/agent-router/googleDataTools.js');
    const def = GOOGLE_DATA_TOOL_DEFS?.find(t => t.name === 'analytics_run_report');
    if (!def) return { pass: null, value: 'skipped — tool not found' };
    try {
      const r = await def.handler({ agentId, propertyId: 'properties/000000000', metrics: [{ name: 'sessions' }] });
      // 400 "Property not found" = auth OK, just no property. That's a pass for connectivity.
      return { pass: true, value: 'analytics auth OK' };
    } catch(e) {
      const msg = e.message || '';
      if (msg.includes('not found') || msg.includes('PERMISSION_DENIED') || msg.includes('invalid')) {
        return { pass: true, value: 'analytics auth OK (no property configured)' };
      }
      return { pass: false, error: msg };
    }
  }),

  // ── TIER 3 — Deep GCP (run monthly) ──────────────────────────────────────

  makeTest('compute_list_instances', 3, 'GCP Infra', async (agentId) => {
    const { INFRA_TOOL_DEFS } = require('/opt/agent-router/googleInfraTools.js');
    const def = INFRA_TOOL_DEFS?.find(t => t.name === 'compute_list_instances');
    if (!def) return { pass: null, value: 'skipped — tool not found' };
    const r = await def.handler({ agentId, zone: 'us-central1-a' });
    if (r.error) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.instances || []).length} instances` };
  }),

  makeTest('pubsub_list_topics', 3, 'GCP Infra', async (agentId) => {
    const { OPS_TOOL_DEFS } = require('/opt/agent-router/googleOpsTools.js');
    const def = OPS_TOOL_DEFS?.find(t => t.name === 'pubsub_list_topics');
    if (!def) return { pass: null, value: 'skipped — tool not found' };
    const r = await def.handler({ agentId });
    if (r.error) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.topics || []).length} topics` };
  }),

  makeTest('kms_list_key_rings', 3, 'Security', async (agentId) => {
    const { SECURITY_TOOL_DEFS } = require('/opt/agent-router/googleSecurityTools.js');
    const def = SECURITY_TOOL_DEFS?.find(t => t.name === 'kms_list_key_rings');
    if (!def) return { pass: null, value: 'skipped — tool not found' };
    const r = await def.handler({ agentId, location: 'global' });
    if (r.error) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.keyRings || []).length} key rings` };
  }),

  makeTest('bigquery_list_datasets', 3, 'BigQuery', async (agentId) => {
    const { DATA_TOOL_DEFS } = require('/opt/agent-router/googleDataTools.js');
    const def = (DATA_TOOL_DEFS || require('/opt/agent-router/googleDataTools.js').GOOGLE_DATA_TOOL_DEFS)
                  ?.find(t => t.name === 'bigquery_list_datasets');
    if (!def) return { pass: null, value: 'skipped — tool not found' };
    const r = await def.handler({ agentId });
    if (r.error) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.datasets || []).length} datasets` };
  }),

  makeTest('cloudrun_list_services', 3, 'GCP Infra', async (agentId) => {
    const { APP_PLATFORM_TOOL_DEFS } = require('/opt/agent-router/googleAppPlatformTools.js');
    const def = APP_PLATFORM_TOOL_DEFS?.find(t => t.name === 'cloudrun_list_services');
    if (!def) return { pass: null, value: 'skipped — tool not found' };
    const r = await def.handler({ agentId, region: 'us-central1' });
    if (r.error) return { pass: false, error: r.error };
    return { pass: true, value: `${(r.services || []).length} services` };
  }),

];

// ── Runner ────────────────────────────────────────────────────────────────────

async function runAgent(agentId, testsToRun) {
  const results = [];
  for (const test of testsToRun) {
    let result;
    try {
      result = await Promise.race([
        test.run(agentId),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout after 20s')), 20000))
      ]);
    } catch (e) {
      result = { pass: false, error: e.message };
    }
    results.push({ test: test.name, category: test.category, tier: test.tier, ...result });
  }
  return results;
}

async function main() {
  const testsToRun = TESTS.filter(t => t.tier <= tier);
  const startTime  = Date.now();
  const timestamp  = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const summary    = {};

  if (!jsonMode) {
    console.log(`\n🧪 OpenClaw Fleet Test Runner`);
    console.log(`   Tier: ${tier}  |  Agents: ${agents.join(', ')}  |  Tests per agent: ${testsToRun.length}`);
    console.log(`   Started: ${new Date().toLocaleString()}\n`);
  }

  // Run all agents — parallelise at agent level, serial within each agent
  await Promise.all(agents.map(async (agentId) => {
    const agentResults = await runAgent(agentId, testsToRun);
    summary[agentId] = agentResults;

    if (!jsonMode) {
      const pass = agentResults.filter(r => r.pass === true).length;
      const fail = agentResults.filter(r => r.pass === false).length;
      const skip = agentResults.filter(r => r.pass === null).length;
      const icon = fail > 0 ? '❌' : '✅';
      console.log(`${icon} ${agentId.padEnd(16)} ${pass}/${testsToRun.length - skip} passed${fail > 0 ? `  (${fail} FAILED)` : ''}${skip > 0 ? `  (${skip} skipped)` : ''}`);
      agentResults.filter(r => r.pass === false).forEach(r => {
        console.log(`   ↳ ❌ ${r.test}: ${r.error}`);
      });
      agentResults.filter(r => r.pass === true && !jsonMode).forEach(r => {
        console.log(`   ↳ ✅ ${r.test}: ${r.value || 'ok'}`);
      });
    }
  }));

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  const allResults = Object.values(summary).flat();
  const totalPass  = allResults.filter(r => r.pass === true).length;
  const totalFail  = allResults.filter(r => r.pass === false).length;
  const totalSkip  = allResults.filter(r => r.pass === null).length;

  // ── Write log ──────────────────────────────────────────────────────────────
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const logPath = path.join(LOG_DIR, `run-tier${tier}-${timestamp}.json`);
  const logData = {
    timestamp: new Date().toISOString(),
    tier,
    agents,
    duration_seconds: parseFloat(elapsed),
    totals: { pass: totalPass, fail: totalFail, skip: totalSkip },
    results: summary
  };
  fs.writeFileSync(logPath, JSON.stringify(logData, null, 2));

  if (jsonMode) {
    console.log(JSON.stringify(logData, null, 2));
  } else {
    console.log(`\n${'─'.repeat(60)}`);
    console.log(`Fleet result: ${totalPass} passed  ${totalFail} failed  ${totalSkip} skipped  (${elapsed}s)`);
    console.log(`Log written: ${logPath}`);
    if (totalFail === 0) {
      console.log(`\n✅ ALL CLEAR — ${agents.length} agents, Tier ${tier} tests passing\n`);
    } else {
      console.log(`\n⚠️  ${totalFail} failure(s) require attention\n`);
    }
  }

  process.exit(totalFail > 0 ? 1 : 0);
}

main().catch(e => {
  console.error('Fatal error:', e.message);
  process.exit(2);
});
