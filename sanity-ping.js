#!/usr/bin/env node
// sanity-ping.js — Validate Notion Agent Checkpoints DB read/write

require('dotenv').config({ path: '/root/.env' });

// Fallback to local .env if /root/.env doesn't exist (local testing on Mac)
if (!process.env.NOTION_TOKEN) {
  require('dotenv').config({ path: '/Users/chrisransford/Desktop/OpenClaw26/.env' });
}

const { writeCheckpoint, readCheckpoint } = require('./checkpoint');

async function sanityPing() {
  console.log('\n─── CHECKPOINT SANITY PING ───\n');
  console.log('Environment check:');
  console.log('  CHECKPOINTS_DB_ID:', process.env.CHECKPOINTS_DB_ID ? '✅ SET' : '❌ MISSING');
  console.log('  NOTION_TOKEN:     ', process.env.NOTION_TOKEN ? '✅ SET' : '❌ MISSING');

  if (!process.env.CHECKPOINTS_DB_ID || !process.env.NOTION_TOKEN) {
    console.error('\n❌ SANITY PING FAILED: Missing environment variables');
    console.error('   Please ensure CHECKPOINTS_DB_ID and NOTION_TOKEN are set in /root/.env');
    process.exit(1);
  }

  try {
    console.log('\n📝 Writing test checkpoint...');
    await writeCheckpoint({
      task_id: 'SANITY-001',
      project: 'LifeScan',
      checkpoint_label: 'sanity_ping_test',
      last_step: 'Sanity ping — verify Notion write',
      sources: ['https://test-source-sanity.com'],
      deliverable_target: 'Sanity test only — safe to delete after verification',
      competitors: ['SanityTestCompetitorA', 'SanityTestCompetitorB'],
      market_summary: 'Test market summary for sanity ping validation'
    });
    console.log('   ✅ Write successful');

    console.log('\n📖 Reading test checkpoint...');
    const result = await readCheckpoint('SANITY-001');
    if (!result) {
      console.error('   ❌ Read returned null — checkpoint not found');
      process.exit(1);
    }
    console.log('   ✅ Read successful');

    console.log('\n📋 Checkpoint contents:');
    console.log('   checkpoint_label :', result.checkpoint_label);
    console.log('   project          :', result.project);
    console.log('   last_step        :', result.last_step);
    console.log('   sources          :', result.sources);
    console.log('   competitors      :', result.competitors);
    console.log('   deliverable_target:', result.deliverable_target);

    const ok = result.checkpoint_label === 'sanity_ping_test'
      && result.project === 'LifeScan'
      && Array.isArray(result.sources)
      && result.sources.length > 0
      && Array.isArray(result.competitors)
      && result.competitors.length > 0;

    console.log('\n─────────────────────────────────');
    if (ok) {
      console.log('✅ ROUND-TRIP VALIDATION PASS');
      console.log('\nCheckpoint system is ready for production use.');
      console.log('You can now safely:');
      console.log('  1. Restart agent-router');
      console.log('  2. Test LifeScanClaw in Slack');
      console.log('  3. Verify checkpoints appear in Notion');
    } else {
      console.log('❌ ROUND-TRIP VALIDATION FAIL');
      console.log('\nData mismatch detected. Check checkpoint.js and buildSystemPrompt.js.');
    }
    console.log('─────────────────────────────────\n');

    process.exit(ok ? 0 : 1);

  } catch (err) {
    console.error('\n❌ SANITY PING ERROR:', err.message);
    console.error('   Stack:', err.stack);
    process.exit(1);
  }
}

sanityPing();
