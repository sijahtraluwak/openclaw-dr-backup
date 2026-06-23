#!/usr/bin/env node
'use strict';
// migrate-soul-triggers.js — replace legacy health trigger strings with {{healthPingTrigger}}
// Idempotent. Handles both legacy values:
//   ck627-ping         (local repo, unchanged)
//   agent health report (droplet, set by earlier sed run)

const fs   = require('fs');
const path = require('path');

const AGENTS_DIR  = process.argv[2] || '/root/rag/agents';
const PLACEHOLDER = '{{healthPingTrigger}}';
const LEGACY      = ['ck627-ping', 'agent health report'];

let modified = 0, skipped = 0;
const anomalies = [];
const counts = {};
LEGACY.forEach(l => { counts[l] = 0; });

function countOccurrences(str, sub) {
  let n = 0, pos = 0;
  while ((pos = str.indexOf(sub, pos)) !== -1) { n++; pos += sub.length; }
  return n;
}

function processDir(dir) {
  let entries;
  try { entries = fs.readdirSync(dir); }
  catch(e) { console.error('Cannot read dir:', dir, e.message); return; }

  for (const entry of entries) {
    const soulFile = path.join(dir, entry, 'SOUL.md');
    if (!fs.existsSync(soulFile)) continue;

    let original;
    try { original = fs.readFileSync(soulFile, 'utf8'); }
    catch(e) { anomalies.push({ file: soulFile, reason: 'read: ' + e.message }); continue; }

    // Already migrated — skip
    if (original.includes(PLACEHOLDER)) { skipped++; continue; }

    const found = LEGACY.filter(l => original.includes(l));
    if (found.length === 0) { skipped++; continue; }

    let content = original;
    for (const l of found) {
      counts[l] += countOccurrences(content, l);
      content = content.split(l).join(PLACEHOLDER);
    }
    // Fix section header
    content = content.split('## Fleet Ping Protocol').join('## Agent Health Protocol');
    // Fix description text
    content = content.split('any fleet health ping').join('any agent health report request');

    if (content === original) { skipped++; continue; }

    try { fs.writeFileSync(soulFile, content, 'utf8'); modified++; console.log('  MODIFIED:', soulFile); }
    catch(e) { anomalies.push({ file: soulFile, reason: 'write: ' + e.message }); }
  }
}

console.log('\n=== migrate-soul-triggers.js ===');
console.log('Agents dir :', AGENTS_DIR);
console.log('Placeholder:', PLACEHOLDER);
console.log('');

processDir(AGENTS_DIR);

console.log('\n=== RESULTS ===');
console.log('Modified :', modified);
console.log('Skipped  :', skipped, '(already clean or placeholder present)');
console.log('Anomalies:', anomalies.length);
anomalies.forEach(a => console.log('  ANOMALY:', a.file, '-', a.reason));
console.log('\nOccurrences replaced:');
for (const [k, v] of Object.entries(counts)) console.log(' ', JSON.stringify(k), '->', v);
console.log('');
