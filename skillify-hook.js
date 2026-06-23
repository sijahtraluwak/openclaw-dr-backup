'use strict';

const fs = require('fs');
const path = require('path');

const SKILLS_DIR = process.env.SKILLS_DIR || '/root/rag/skills';
let _watcher = null;

function startSkillWatcher(toolsModule) {
  if (_watcher) return;
  if (!fs.existsSync(SKILLS_DIR)) {
    console.log(`[SKILLIFY-HOOK] Skills directory ${SKILLS_DIR} does not exist — skipping watcher`);
    return;
  }

  _watcher = fs.watch(SKILLS_DIR, { persistent: false }, (eventType, filename) => {
    if (!filename || !filename.endsWith('.skill.md')) return;
    console.log(`[SKILLIFY-HOOK] Detected ${eventType} on ${filename} — refreshing skill cache`);
    if (toolsModule && typeof toolsModule.discoverSkills === 'function') {
      toolsModule.discoverSkills();
    }
  });

  _watcher.on('error', (err) => {
    console.error('[SKILLIFY-HOOK] Watcher error:', err.message);
  });

  console.log(`[SKILLIFY-HOOK] Watching ${SKILLS_DIR} for skill changes`);
}

function stopSkillWatcher() {
  if (_watcher) {
    _watcher.close();
    _watcher = null;
    console.log('[SKILLIFY-HOOK] Watcher stopped');
  }
}

module.exports = { startSkillWatcher, stopSkillWatcher };
