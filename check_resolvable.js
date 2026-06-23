#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const SKILLS_DIR = process.env.SKILLS_DIR || '/root/rag/skills';
let exitCode = 0;

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  exitCode = 1;
}

function pass(msg) {
  console.log(`PASS: ${msg}`);
}

// 1. Skills directory exists with ≥3 files
if (!fs.existsSync(SKILLS_DIR)) {
  fail(`Skills directory ${SKILLS_DIR} does not exist`);
} else {
  const files = fs.readdirSync(SKILLS_DIR).filter(f => f.endsWith('.skill.md'));
  if (files.length >= 3) {
    pass(`${files.length} skill files found in ${SKILLS_DIR}`);
  } else {
    fail(`Only ${files.length} skill files — need ≥3`);
  }
}

// 2. tools.js exports run_skill
try {
  const tools = require('./tools');
  if (typeof tools.runSkill === 'function') {
    pass('runSkill exported from tools.js');
  } else {
    fail('runSkill not exported from tools.js');
  }

  if (typeof tools.discoverSkills === 'function') {
    pass('discoverSkills exported from tools.js');
  } else {
    fail('discoverSkills not exported from tools.js');
  }

  const defs = tools.TOOL_DEFINITIONS;
  const hasRunSkill = defs.some(d => d.name === 'run_skill');
  const hasListSkills = defs.some(d => d.name === 'list_skills');
  if (hasRunSkill) pass('run_skill registered in TOOL_DEFINITIONS');
  else fail('run_skill not in TOOL_DEFINITIONS');
  if (hasListSkills) pass('list_skills registered in TOOL_DEFINITIONS');
  else fail('list_skills not in TOOL_DEFINITIONS');
} catch (e) {
  fail(`Cannot require tools.js: ${e.message}`);
}

// 3. skillify-hook.js exists and exports correctly
try {
  const hook = require('./skillify-hook');
  if (typeof hook.startSkillWatcher === 'function') {
    pass('skillify-hook.js exports startSkillWatcher');
  } else {
    fail('skillify-hook.js missing startSkillWatcher');
  }
} catch (e) {
  fail(`Cannot require skillify-hook.js: ${e.message}`);
}

// 4. SKILLS_AND_AGENTS.md exists
if (fs.existsSync(path.join(__dirname, 'SKILLS_AND_AGENTS.md'))) {
  pass('SKILLS_AND_AGENTS.md exists');
} else {
  fail('SKILLS_AND_AGENTS.md missing');
}

console.log(`\n${exitCode === 0 ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'}`);
process.exit(exitCode);
