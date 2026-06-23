// /Users/chrisransford/Desktop/OpenClaw26/services/agent-router/checkpoint.js
// Fleet-wide durable checkpoint store — Notion-backed, upserted by task_id.
// Uses raw HTTPS (not @notionhq/client) to match the forked SDK on the droplet.
const https = require('https');
const fs = require('fs');
const path = require('path');

// DB created 2026-05-04 via KrispyClaw integration token — full access confirmed
const CHECKPOINTS_DB_ID = process.env.CHECKPOINTS_DB_ID || '35628547-eaa7-81bf-9c01-f3fbf502d61e';
const CACHE_FILE = process.env.CHECKPOINT_CACHE_FILE || path.join('/tmp', '.checkpoint_cache.json');
const NOTION_VERSION = '2022-06-28';

// ── Local cache (resilience fallback — Notion is authoritative) ──────────────

function loadCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  } catch (e) {
    console.warn('[CHECKPOINT] Cache read error:', e.message);
  }
  return {};
}

function saveCache(cache) {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2), 'utf8');
  } catch (e) {
    console.warn('[CHECKPOINT] Cache write error:', e.message);
  }
}

// ── Raw Notion HTTPS helper ───────────────────────────────────────────────────

function notionRequest({ method, notionPath, body }) {
  return new Promise((resolve, reject) => {
    const token = process.env.NOTION_TOKEN;
    if (!token) return reject(new Error('NOTION_TOKEN not set'));
    const bodyStr = body ? JSON.stringify(body) : '';
    const req = https.request({
      hostname: 'api.notion.com',
      path: notionPath,
      method,
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Notion-Version': NOTION_VERSION,
        ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {})
      }
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try { resolve(JSON.parse(d)); }
        catch (e) { reject(new Error('JSON parse error: ' + d.slice(0, 100))); }
      });
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

// ── Query: find existing checkpoint page by task_id ───────────────────────────

async function findNotionPage(task_id) {
  try {
    const res = await notionRequest({
      method: 'POST',
      notionPath: `/v1/databases/${CHECKPOINTS_DB_ID}/query`,
      body: { filter: { property: 'task_id', title: { equals: task_id } }, page_size: 1 }
    });
    if (res.object === 'error') {
      console.warn('[CHECKPOINT] Notion query error:', res.message);
      return null;
    }
    return res.results?.[0] || null;
  } catch (e) {
    console.warn('[CHECKPOINT] Notion query error:', e.message);
    return null;
  }
}

// ── Build Notion property payload ─────────────────────────────────────────────

function buildProps(data) {
  const {
    task_id, project = '', agent_id = '', owner = '', current_stage = '',
    last_completed = '', next_action = '', output_summary = '',
    output_link = '', artifacts = [], memory_scope = '', status = 'active'
  } = data;

  const props = {
    task_id:        { title:     [{ text: { content: task_id } }] },
    project:        { rich_text: [{ text: { content: project } }] },
    agent_id:       { rich_text: [{ text: { content: agent_id } }] },
    owner:          { rich_text: [{ text: { content: owner } }] },
    current_stage:  { rich_text: [{ text: { content: current_stage } }] },
    last_completed: { rich_text: [{ text: { content: last_completed.slice(0, 2000) } }] },
    next_action:    { rich_text: [{ text: { content: next_action } }] },
    output_summary: { rich_text: [{ text: { content: output_summary.slice(0, 2000) } }] },
    artifacts:      { rich_text: [{ text: { content: JSON.stringify(artifacts).slice(0, 1900) } }] },
    memory_scope:   { rich_text: [{ text: { content: memory_scope || project.toLowerCase() } }] },
    status:         { select:    { name: status } },
    updated_at:     { date:      { start: new Date().toISOString() } }
  };

  if (output_link) props.output_link = { url: output_link };
  return props;
}

// ── Write (upsert) checkpoint to Notion + local cache ────────────────────────

async function writeCheckpoint(data) {
  const { task_id } = data;
  if (!task_id) {
    console.warn('[CHECKPOINT] writeCheckpoint called without task_id — skipping');
    return;
  }

  try {
    const existing = await findNotionPage(task_id);
    const props = buildProps(data);

    if (existing) {
      const r = await notionRequest({ method: 'PATCH', notionPath: `/v1/pages/${existing.id}`, body: { properties: props } });
      if (r.object === 'error') throw new Error(r.message);
      console.log(`[CHECKPOINT] Updated: ${task_id}`);
    } else {
      const r = await notionRequest({ method: 'POST', notionPath: '/v1/pages', body: { parent: { database_id: CHECKPOINTS_DB_ID }, properties: props } });
      if (r.object === 'error') throw new Error(r.message);
      console.log(`[CHECKPOINT] Created: ${task_id}`);
    }
  } catch (e) {
    console.error('[CHECKPOINT] Notion write error:', e.message);
  }

  // Always update local cache (used as fallback)
  const cache = loadCache();
  cache[task_id] = {
    task_id,
    project:        data.project        || '',
    agent_id:       data.agent_id       || '',
    owner:          data.owner          || '',
    current_stage:  data.current_stage  || '',
    last_completed: data.last_completed || '',
    next_action:    data.next_action    || '',
    output_summary: data.output_summary || '',
    output_link:    data.output_link    || '',
    artifacts:      Array.isArray(data.artifacts) ? data.artifacts : [],
    memory_scope:   data.memory_scope   || (data.project || '').toLowerCase(),
    status:         data.status         || 'active',
    updated_at:     new Date().toISOString()
  };
  saveCache(cache);
}

// ── Read checkpoint: Notion first, fall back to local cache ──────────────────

async function readCheckpoint(task_id) {
  if (!task_id) return null;

  try {
    const page = await findNotionPage(task_id);
    if (page) {
      const p = page.properties;
      const getText = (prop) => p[prop]?.rich_text?.[0]?.plain_text || '';
      const result = {
        task_id:        p.task_id?.title?.[0]?.plain_text || task_id,
        project:        getText('project'),
        agent_id:       getText('agent_id'),
        owner:          getText('owner'),
        current_stage:  getText('current_stage'),
        last_completed: getText('last_completed'),
        next_action:    getText('next_action'),
        output_summary: getText('output_summary'),
        output_link:    p.output_link?.url || '',
        artifacts:      (() => { try { return JSON.parse(getText('artifacts')); } catch { return []; } })(),
        memory_scope:   getText('memory_scope'),
        status:         p.status?.select?.name || 'active',
        updated_at:     p.updated_at?.date?.start || ''
      };
      const cache = loadCache();
      cache[task_id] = result;
      saveCache(cache);
      return result;
    }
  } catch (e) {
    console.warn('[CHECKPOINT] Notion read error, falling back to cache:', e.message);
  }

  const cache = loadCache();
  return cache[task_id] || null;
}

// ── Mark checkpoint complete ──────────────────────────────────────────────────

async function completeCheckpoint(task_id) {
  const existing = await readCheckpoint(task_id);
  if (!existing) return;
  await writeCheckpoint({ ...existing, status: 'completed' });
}

// ── Infer task_id from agent config or message text ──────────────────────────

function inferTaskId(agentId, messageText) {
  const match = (messageText || '').match(/\b([A-Z]{2,5}-\d{3,4})\b/);
  if (match) return match[1];
  const agentDefaults = {
    lifescan: 'LIF-001',
    fractal:  'FRC-001',
    nowtrax:  'NTX-001',
    rusutsu:  'RST-001'
  };
  return agentDefaults[agentId] || null;
}

module.exports = { writeCheckpoint, readCheckpoint, completeCheckpoint, inferTaskId };
