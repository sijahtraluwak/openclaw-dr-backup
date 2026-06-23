'use strict';

const { exec } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BUN = '/root/.bun/bin/bun';
const CLI = '/opt/gbrain/src/cli.ts';
const CWD = '/opt/gbrain';
const GBRAIN_ENV = {
  ...process.env,
  GBRAIN_HOME: '/opt/gbrain-data',
  PATH: '/root/.bun/bin:' + (process.env.PATH || ''),
};

const MAX_CONCURRENT = 3;
let active = 0;
const waiting = [];

function semaphore(fn) {
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (active < MAX_CONCURRENT) {
        active++;
        fn().then(resolve, reject).finally(() => {
          active--;
          if (waiting.length > 0) waiting.shift()();
        });
      } else {
        waiting.push(attempt);
      }
    };
    attempt();
  });
}

let writeQueue = Promise.resolve();
function enqueueWrite(fn) {
  const p = writeQueue.then(fn).catch(e => { throw e; });
  writeQueue = p.catch(() => {});
  return p;
}

function run(cmd, timeoutMs) {
  return new Promise((resolve, reject) => {
    exec(cmd, { cwd: CWD, timeout: timeoutMs || 10000, shell: '/bin/bash', env: GBRAIN_ENV }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || '').split('\n').filter(l => !l.startsWith('[ai.')).join(' ').trim();
        return reject(new Error(msg.slice(0, 300) || err.message));
      }
      resolve(stdout.split('\n').filter(l => !l.startsWith('[ai.')).join('\n').trim());
    });
  });
}

function readPage(slug) {
  return semaphore(async () => {
    try {
      return await run(BUN + ' run ' + CLI + ' get ' + slug);
    } catch (e) {
      if (!slug.endsWith('-context')) console.error('[GBRAIN-READ] ' + slug + ': ' + e.message);
      return null;
    }
  });
}

function writePage(slug, content) {
  return enqueueWrite(async () => {
    const tmp = path.join(os.tmpdir(), 'gbrain-' + Date.now() + '.md');
    try {
      fs.writeFileSync(tmp, content);
      const out = await run(BUN + ' run ' + CLI + ' put ' + slug + ' < ' + tmp, 15000);
      return out;
    } catch (e) {
      if (!e.message || !e.message.includes('PGLite')) console.error('[GBRAIN-WRITE] ' + slug + ': ' + e.message);
      return null;
    } finally {
      try { fs.unlinkSync(tmp); } catch (_) {}
    }
  });
}

function queryBrain(question) {
  return semaphore(async () => {
    try {
      const safe = question.replace(/'/g, "'\\'");
      const out = await run(BUN + " run " + CLI + " query '" + safe + "' -k 5");
      if (!out) return [];
      return out.split('\n').filter(Boolean).map(line => {
        const m = line.match(/^\[([\d.]+)\]\s+(\S+)\s+--\s+(.*)$/);
        if (!m) return null;
        return { score: parseFloat(m[1]), slug: m[2], snippet: m[3] };
      }).filter(Boolean);
    } catch (e) {
      console.error('[GBRAIN-QUERY] ' + e.message);
      return null;
    }
  });
}

module.exports = { readPage, writePage, queryBrain };
