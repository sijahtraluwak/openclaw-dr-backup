'use strict';
// ── OC-030: Fleet-Wide Execution Policy ───────────────────────────────────────
// Single source of truth for all agent execution behavior.
// Reads fleet-execution-policy.json (operational config) and
// agent-model-config.json (model tier policy, CK-MODEL-FLEET-002).
// Hot-reloads on file change (10s poll) so config changes don't need restarts.
//
// Model resolution priority (highest wins):
//   1. fleet-execution-policy.json agents[agentId].model  (explicit operational override)
//   2. agent-model-config.json haiku/sonnet arrays        (fleet model tier policy)
//   3. fleet-execution-policy.json default.model          (fleet-wide default)

const fs   = require('fs');
const path = require('path');

const POLICY_PATH      = path.join(__dirname, 'fleet-execution-policy.json');
const AGENT_MODEL_PATH = path.join(__dirname, 'agent-model-config.json');

let _policy = null;
let _policyMtime = 0;

function _load() {
  try {
    const stat = fs.statSync(POLICY_PATH);
    if (stat.mtimeMs === _policyMtime && _policy) return _policy;
    _policy = JSON.parse(fs.readFileSync(POLICY_PATH, 'utf8'));
    _policyMtime = stat.mtimeMs;
    if (_policyMtime > 0) {
      console.log(`[OC-030] fleet-execution-policy.json loaded v${_policy._version}`);
    }
  } catch (e) {
    console.error('[OC-030] Policy load failed:', e.message, '— using last good policy or hardcoded defaults');
    if (!_policy) _policy = { default: {}, agents: {} };
  }
  return _policy;
}

// ── CK-MODEL-FLEET-002: agent-model-config.json loader ───────────────────────
// Secondary config: maps agent IDs to model tiers (haiku/sonnet arrays).
// Hot-reloads alongside the primary policy. Never throws — silently uses last
// good config or empty defaults if the file is missing or malformed.

let _agentModelConfig     = null;
let _agentModelConfigMtime = 0;

function _loadAgentModelConfig() {
  try {
    const stat = fs.statSync(AGENT_MODEL_PATH);
    if (stat.mtimeMs === _agentModelConfigMtime && _agentModelConfig) return _agentModelConfig;
    _agentModelConfig      = JSON.parse(fs.readFileSync(AGENT_MODEL_PATH, 'utf8'));
    _agentModelConfigMtime = stat.mtimeMs;
    console.log('[CK-MODEL-FLEET-002] agent-model-config.json loaded');
  } catch (e) {
    if (!_agentModelConfig) {
      _agentModelConfig = { haiku: [], sonnet: [], model_ids: { haiku: 'claude-haiku-4-5-20251001', sonnet: 'claude-sonnet-4-6' } };
    }
  }
  return _agentModelConfig;
}

// Returns the model ID for an agent based on agent-model-config.json tier arrays.
// Returns null if the agent isn't listed (caller falls through to fleet default).
function _modelFromAgentConfig(agentId) {
  const amc = _loadAgentModelConfig();
  const ids = amc.model_ids || {};
  if ((amc.sonnet || []).includes(agentId)) return ids.sonnet || 'claude-sonnet-4-6';
  if ((amc.haiku  || []).includes(agentId)) return ids.haiku  || 'claude-haiku-4-5-20251001';
  return null;
}

// Hot-reload every 10 seconds
setInterval(() => {
  try { _load(); } catch (_) {}
  try { _loadAgentModelConfig(); } catch (_) {}
}, 10000).unref();

// Merge default + agent override (shallow merge per section)
function getAgentPolicy(agentId) {
  const p   = _load();
  const def = p.default  || {};
  const ovr = (p.agents  || {})[agentId] || {};

  // Deep-merge each section
  function merge(key) {
    if (ovr[key] === undefined) return def[key];
    if (typeof def[key] !== 'object' || typeof ovr[key] !== 'object') return ovr[key];
    return Object.assign({}, def[key], ovr[key]);
  }

  return {
    model:                    ovr.model                    || _modelFromAgentConfig(agentId) || def.model || 'claude-sonnet-4-6',
    tool_round_cap:           ovr.tool_round_cap           ?? def.tool_round_cap           ?? 50,
    haiku_fallback_enabled:   ovr.haiku_fallback_enabled   ?? def.haiku_fallback_enabled   ?? true,
    tool_result_summarisation: merge('tool_result_summarisation'),
    context_compaction:       merge('context_compaction'),
    polling:                  merge('polling'),
    cache:                    merge('cache'),
    retry:                    merge('retry'),
    _agent:                   agentId,
  };
}

// ── Convenience accessors ─────────────────────────────────────────────────────

function getModel(agentId) {
  return getAgentPolicy(agentId).model;
}

function getToolRoundCap(agentId) {
  return getAgentPolicy(agentId).tool_round_cap;
}

function getPollConfig(agentId) {
  return getAgentPolicy(agentId).polling || {};
}

function getCacheConfig(agentId) {
  return getAgentPolicy(agentId).cache || {};
}

function getRetryConfig(agentId) {
  return getAgentPolicy(agentId).retry || {};
}

function getSummarisationConfig(agentId) {
  return getAgentPolicy(agentId).tool_result_summarisation || {};
}

function isHaikuFallbackEnabled(agentId) {
  return !!getAgentPolicy(agentId).haiku_fallback_enabled;
}

function getDefaultModel() {
  return (_load().default || {}).model || 'claude-sonnet-4-6';
}

// ── CK-MODEL-FLEET-003: Auto-escalation config accessor ──────────────────────
// Returns token_threshold (int) and task_types (Set<string>) from the
// fleet-execution-policy.json default.escalation section. Hot-reloads
// automatically via _load() — no restart needed to add a task type.

function getEscalationConfig() {
  const esc = ((_load().default) || {}).escalation || {};
  return {
    token_threshold: typeof esc.token_threshold === 'number' ? esc.token_threshold : 4000,
    task_types:      Array.isArray(esc.task_types) ? new Set(esc.task_types) : new Set(),
  };
}

// ── Shared cache interface ────────────────────────────────────────────────────
// Returns a namespaced cache helper backed by the shared base_dir.
// Agents use: const cache = agentCache('boxingtool'); cache.read(key) / cache.write(key, data)

function agentCache(namespace, opts) {
  const p       = _load();
  const baseDir = ((p.default || {}).cache || {}).base_dir || '/opt/agent-router/cache';
  const cacheDir = path.join(baseDir, namespace);
  const enabled  = opts && opts.enabled !== undefined ? opts.enabled : true;
  const defaultTTL = (opts && opts.ttl_hours) ? opts.ttl_hours * 3600000 : 168 * 3600000;

  function ensureDir(sub) {
    const d = sub ? path.join(cacheDir, sub) : cacheDir;
    try { fs.mkdirSync(d, { recursive: true }); } catch (_) {}
    return d;
  }

  function keyToPath(key, sub) {
    const dir = ensureDir(sub);
    return path.join(dir, key.replace(/[^a-z0-9_\-\.]/gi, '_') + '.json');
  }

  function read(key, opts2) {
    if (!enabled) return null;
    const ttl = (opts2 && opts2.ttl_ms) ? opts2.ttl_ms : defaultTTL;
    const sub  = opts2 && opts2.sub;
    const fp   = keyToPath(key, sub);
    try {
      if (!fs.existsSync(fp)) return null;
      const mtime = fs.statSync(fp).mtimeMs;
      if (Date.now() - mtime > ttl) {
        console.log(`[CACHE:${namespace}] EXPIRED key=${key}`);
        return null;
      }
      const raw  = fs.readFileSync(fp, 'utf8');
      const data = JSON.parse(raw);
      console.log(`[CACHE:${namespace}] HIT key=${key} size_chars=${raw.length} est_tokens=${Math.ceil(raw.length/4)}`);
      return data;
    } catch (e) {
      console.warn(`[CACHE:${namespace}] READ_ERR key=${key} err=${e.message}`);
      return null;
    }
  }

  function write(key, data, opts2) {
    if (!enabled) return;
    const sub = opts2 && opts2.sub;
    const fp  = keyToPath(key, sub);
    try {
      const raw = JSON.stringify(data);
      fs.writeFileSync(fp, raw, 'utf8');
      console.log(`[CACHE:${namespace}] MISS→WRT key=${key} size_chars=${raw.length} est_tokens=${Math.ceil(raw.length/4)}`);
    } catch (e) {
      console.warn(`[CACHE:${namespace}] WRITE_ERR key=${key} err=${e.message}`);
    }
  }

  function invalidate(key, opts2) {
    const sub = opts2 && opts2.sub;
    const fp  = keyToPath(key, sub);
    try {
      if (fs.existsSync(fp)) { fs.unlinkSync(fp); console.log(`[CACHE:${namespace}] INVALIDATED key=${key}`); }
    } catch (e) { console.warn(`[CACHE:${namespace}] INVALIDATE_ERR key=${key}`); }
  }

  return { read, write, invalidate, ensureDir, namespace };
}

// ── Shared polling engine ─────────────────────────────────────────────────────
// Usage: await pollWithBackoff(jobId, fetchStatus, policy.polling)
// fetchStatus(jobId) → { status, ...data } — caller provides the fetch fn
// Returns: { status, data, polls_taken, total_wait_seconds, poll_log }

async function pollWithBackoff(jobId, fetchStatus, pollConfig) {
  const schedule    = (pollConfig.schedule_seconds || [20, 20, 20, 60, 60, 180]).slice(0, pollConfig.max_polls || 6);
  const maxWaitSec  = pollConfig.max_wait_seconds || 360;
  const startTime   = Date.now();
  const pollLog     = [];

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  function isTerminal(s) { return s === 'complete' || s === 'completed' || s === 'failed' || s === 'error'; }

  async function doPoll(idx) {
    const result = await fetchStatus(jobId);
    const status = (result && result.status) || 'unknown';
    pollLog.push({ poll: idx, status, cache_hit: !!(result && result._from_cache) });
    return { status, data: result };
  }

  // Poll 1: immediate
  let { status, data } = await doPoll(1);

  for (let i = 0; i < schedule.length; i++) {
    if (isTerminal(status)) break;
    const delaySec = schedule[i];
    if ((Date.now() - startTime) / 1000 + delaySec > maxWaitSec) break;
    pollLog[pollLog.length - 1].delay_before_next_s = delaySec;
    await sleep(delaySec * 1000);
    const next = await doPoll(i + 2);
    status = next.status;
    data   = next.data;
  }

  return {
    status,
    data,
    polls_taken:        pollLog.length,
    total_wait_seconds: Math.round((Date.now() - startTime) / 1000),
    poll_log:           pollLog,
  };
}

// ── Shared retry helper ───────────────────────────────────────────────────────
// Usage: await retryWithBackoff(fn, retryConfig)

async function retryWithBackoff(fn, retryConfig) {
  const maxRetries   = (retryConfig && retryConfig.max_retries)    || 1;
  const backoffSecs  = (retryConfig && retryConfig.backoff_seconds) || [2, 5];
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try { return await fn(attempt); }
    catch (e) {
      lastErr = e;
      if (attempt < maxRetries) {
        const delay = (backoffSecs[attempt] || backoffSecs[backoffSecs.length - 1]) * 1000;
        await new Promise(r => setTimeout(r, delay));
      }
    }
  }
  throw lastErr;
}

// Initial load
_load();

// ── OC-032: Experiment assignment ────────────────────────────────────────────
// Deterministic assignment using a hash of (experimentId, assignmentKey value).
// Returns null if no active experiment for this agent, or if not in variant sample.

function _hashMod(str, mod) {
  // Simple djb2-style hash, no crypto dependency
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h) + str.charCodeAt(i);
  return Math.abs(h) % mod;
}

function resolveExperiment(agentId, assignmentKeyValue) {
  const p = _load();
  const experiments = p.experiments || {};

  // Find active experiment for this agent
  const expEntry = Object.entries(experiments).find(
    ([, cfg]) => cfg.agent === agentId && cfg.status === 'active'
  );
  if (!expEntry) return null;

  const [expId, cfg] = expEntry;
  const alloc  = cfg.allocation_percent || 0;
  const keyVal = String(assignmentKeyValue || Math.random());
  const bucket = _hashMod(expId + ':' + keyVal, 100);
  const inVariant = bucket < alloc;
  const group  = inVariant ? 'variant' : 'control';
  const chosen = inVariant ? cfg.variant : cfg.control;

  return {
    experiment_id:    expId,
    experiment_group: group,
    effective_model:  chosen.model || getModel(agentId),
    effective_tool_round_cap: chosen.tool_round_cap || getToolRoundCap(agentId),
    allocation_percent: alloc,
    bucket,
  };
}

// Merge experiment overrides into base agent policy
function getAgentPolicyWithExperiment(agentId, assignmentKeyValue) {
  const base = getAgentPolicy(agentId);
  const exp  = resolveExperiment(agentId, assignmentKeyValue);
  if (!exp) return { ...base, experiment: null };
  return {
    ...base,
    model:         exp.effective_model,
    tool_round_cap: exp.effective_tool_round_cap,
    experiment: exp,
  };
}

// Initial load of both configs
_loadAgentModelConfig();

module.exports = {
  getAgentPolicy,
  getModel,
  getDefaultModel,
  getToolRoundCap,
  getPollConfig,
  getCacheConfig,
  getRetryConfig,
  getSummarisationConfig,
  isHaikuFallbackEnabled,
  getEscalationConfig,
  agentCache,
  pollWithBackoff,
  retryWithBackoff,
  resolveExperiment,
  getAgentPolicyWithExperiment,
};
