'use strict';
// ── CK-2234 Phase B: PAPERCLIP-BUDGET fanout executor + daily budget enforcement
// Factory function: call require('./fanout-executor')(deps) to get executor exports.
// All Anthropic SDK + ledger dependencies are injected to avoid circular imports.

var costAlerts = require('./slack-cost-alerts'); // CK-FLEET-COST-002 Slack alerting
var fs   = require('fs');
var path = require('path');
var HAIKU_MODEL           = 'claude-haiku-4-5-20251001';
var FANOUT_CHILD_COST_EST = 0.03; // conservative per-child cost estimate (Haiku)

module.exports = function createFanoutExecutor(deps) {
  var client            = deps.client;
  var FANOUT_CONFIG     = deps.FANOUT_CONFIG;
  var calculateCostUsd  = deps.calculateCostUsd;
  var ledgerRecord      = deps.ledgerRecord;
  var getLedgerForAgent = deps.getLedgerForAgent;

  // ── BUDGET_CONFIG ────────────────────────────────────────────────────────────
  var BUDGET_CONFIG = {
    defaultDailyUsd: parseFloat(process.env.AGENT_DAILY_BUDGET_USD_DEFAULT || '1.00'),
    softPct:         parseFloat(process.env.AGENT_DAILY_BUDGET_SOFT_PCT    || '0.80'),
    // hardEnforcement can be disabled via env for staging/testing
    hardEnforcement: (process.env.AGENT_DAILY_BUDGET_HARD_ENFORCEMENT || 'true').toLowerCase() !== 'false',
  };
  console.log('[CK-2234-B] BUDGET_CONFIG loaded:', JSON.stringify(BUDGET_CONFIG));

  // ── OC-027: Tool result summarisation env config ──────────────────────────
  // Set TOOL_RESULT_SUMMARISATION_ENABLED=false to bypass ALL summarisation.
  var TOOL_RESULT_SUMMARISATION_ENABLED          = (process.env.TOOL_RESULT_SUMMARISATION_ENABLED || 'true').toLowerCase() !== 'false';
  var TOOL_RESULT_SUMMARISATION_MIN_CHARS        = parseInt(process.env.TOOL_RESULT_SUMMARISATION_MIN_CHARS || '800', 10);
  var TOOL_RESULT_SUMMARISATION_MODEL            = process.env.TOOL_RESULT_SUMMARISATION_MODEL || HAIKU_MODEL;
  var TOOL_RESULT_SUMMARISATION_MAX_OUTPUT_CHARS = parseInt(process.env.TOOL_RESULT_SUMMARISATION_MAX_OUTPUT_CHARS || '1200', 10);
  console.log('[OC-027] TOOL_RESULT_SUMMARISATION config:', JSON.stringify({
    enabled: TOOL_RESULT_SUMMARISATION_ENABLED,
    min_chars: TOOL_RESULT_SUMMARISATION_MIN_CHARS,
    model: TOOL_RESULT_SUMMARISATION_MODEL,
    max_output_chars: TOOL_RESULT_SUMMARISATION_MAX_OUTPUT_CHARS
  }));

  // ── CK-2234-C: Global cap + tiered per-agent caps ───────────────────────────
  // TODO: set GLOBAL_DAILY_CAP_USD env var (default: $20/day across all agents)
  var GLOBAL_DAILY_CAP = parseFloat(process.env.GLOBAL_DAILY_CAP_USD) || 20.00;
  // TODO: tune per-tier daily caps (USD per agent per day)
  var TIER_CONFIG = {
    critical:     { dailyCap: Infinity },  // bound only by GLOBAL_DAILY_CAP
    elevated:     { dailyCap: 30.00 }, // holodive group hard cap
    core:         { dailyCap: 5.00 },
    experimental: { dailyCap: 1.00 },
  };
  // Agent tier assignments — controls per-agent daily cap via TIER_CONFIG above.
  // DEFAULT_TIER = 'core' applies to any agent not listed here.
  // To change a cap: adjust TIER_CONFIG values, not this map.
  var AGENT_TIER = {
    // ── Critical: no per-agent cap (Infinity); only GLOBAL_DAILY_CAP applies ──
    'cransford':      'critical',  // owner's personal agent — always unrestricted
    'brainintuition': 'critical',  // BrainINTuition — primary business AI
    'sijahtra':       'critical',  // Sijahtra — flagship business agent

    // ── Core: $5.00/day per agent ─────────────────────────────────────────────
    'nowtrax':          'core',
    'fractalhomes':     'core',
    'work4mesoon':      'core',
    'myprivacytool':    'core',
    'contrapreneurs':   'core',
    'salestool':        'core',   // TODO: verify SalesTOOL.IO production volume
    'holodive':            'elevated',
    'holodive-marketing':  'elevated',
    'holodive-ops':        'elevated',
    'holodive-research':   'elevated',
    'holodive-sales':      'elevated',
    'holodive-hardware':   'elevated',
    'lifescan':         'core',   // TODO: confirm active production usage
    'lovecats':         'core',
    'ballsandbikes':    'core',
    'ybike':            'core',
    'sunsetutila':      'core',
    'livingart':        'core',
    'elobabe':          'core',
    'rusutsu':          'core',
    'boxingtool':       'core',
    'theargame':        'core',   // TheARgame — production game agent
    '14thecube':        'core',
    '12eblock5':        'core',   // TODO: confirm role (address/location agent?)
    'dolphinsintuition':'core',
    'hotmail':          'core',   // TODO: email-proxy agent — review if experimental is more appropriate
    'yahoo':            'core',   // TODO: email-proxy agent — review if experimental is more appropriate

    // ── Experimental: $1.00/day per agent ────────────────────────────────────
    'testingnt69':  'experimental',  // test agent — low cap intentional
    'testingnt7':   'experimental',  // test agent — low cap intentional
  };
  var DEFAULT_TIER = 'core';
  function getAgentTier(agentId) { return AGENT_TIER[agentId] || DEFAULT_TIER; }

  // ── OC-030: Tool-round caps now from fleet-execution-policy.json ─────────────
  // Replaces hardcoded AGENT_TOOL_LIMITS. Edit fleet-execution-policy.json
  // to change per-agent caps without code changes.
  var _execPolicy;
  try { _execPolicy = require('./execution-policy'); } catch(e) { _execPolicy = null; }
  var DEFAULT_MAX_TOOL_ROUNDS = 50;
  function getAgentMaxToolRounds(agentId) {
    if (_execPolicy) {
      try { return _execPolicy.getToolRoundCap(agentId); } catch(_) {}
    }
    return DEFAULT_MAX_TOOL_ROUNDS;
  }
  function getAgentTierCap(agentId) {
    var t = getAgentTier(agentId);
    return (TIER_CONFIG[t] || TIER_CONFIG[DEFAULT_TIER]).dailyCap;
  }

  // Per-agent budget overrides — in-memory map; hook point for future Notion/JSON persistence
  var _agentBudgetOverrides = {};

  function getAgentDailyBudget(agentId) {
    return typeof _agentBudgetOverrides[agentId] === 'number'
      ? _agentBudgetOverrides[agentId]
      : getAgentTierCap(agentId);
  }

  function setAgentBudget(agentId, usd) {
    _agentBudgetOverrides[agentId] = parseFloat(usd);
    console.log('[BUDGET] override set:', agentId, '=', usd);
  }

  // ── buildBlockedReceipt ──────────────────────────────────────────────────────
  // Receipt for requests blocked before any LLM call (hard limit, or fanout cap hit).
  function buildBlockedReceipt(agentId, reason, threshold, spentToday, dailyBudget) {
    var agentLedger = getLedgerForAgent(agentId);
    var spent  = (typeof spentToday  === 'number') ? spentToday  : (agentLedger ? agentLedger.total_cost_usd : 0);
    var budget = (typeof dailyBudget === 'number') ? dailyBudget : getAgentDailyBudget(agentId);
    return {
      fanout_requested:      0,
      fanout_executed:       0,
      fanout_blocked_reason: reason,
      budget_snapshot: {
        per_request_max_cost_usd:         FANOUT_CONFIG.maxCostUsd,
        estimated_per_request_cost_usd:   0,
        agent_daily_budget_usd:           budget,
        agent_daily_total_usd:            spent,
        agent_daily_remaining_usd:        parseFloat(Math.max(0, budget - spent).toFixed(6)),
        agent_daily_request_count:        agentLedger ? agentLedger.request_count : 0,
        budget_threshold:                 threshold || null,
      },
    };
  }

  // ── createSemaphore ──────────────────────────────────────────────────────────
  // Simple counting semaphore for FANOUT_MAX_CONCURRENCY enforcement.
  function createSemaphore(max) {
    var running = 0;
    var queue   = [];
    function release() {
      running--;
      if (queue.length > 0) {
        var next = queue.shift();
        running++;
        next();
      }
    }
    return async function acquire(fn) {
      if (running < max) {
        running++;
        try { return await fn(); } finally { release(); }
      }
      return new Promise(function(resolve, reject) {
        queue.push(async function() {
          try { resolve(await fn()); } catch(e) { reject(e); } finally { release(); }
        });
      });
    };
  }

  // ── withTimeout ──────────────────────────────────────────────────────────────
  function withTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise(function(_, reject) {
        setTimeout(function() { reject(new Error('FANOUT_CHILD_TIMEOUT')); }, ms);
      }),
    ]);
  }

  // ── executeFanout ────────────────────────────────────────────────────────────
  // children: Array<{ prompt, targetAgentId?, maxTokens?, estimatedCostUsd? }>
  // parentEstimatedCostUsd: rough estimate for the parent call (used in combined cap check)
  async function executeFanout(opts) {
    var agentId                = opts.agentId;
    var children               = opts.children || [];
    var parentEstimatedCostUsd = opts.parentEstimatedCostUsd || 0;

    var result = {
      executed:             0,
      blocked_reason:       null,
      children_results:     [],
      total_child_cost_usd: 0,
    };

    // ── Kill switch ──────────────────────────────────────────────────────────
    if (FANOUT_CONFIG.disabled) {
      result.blocked_reason = 'FANOUT_DISABLED';
      return result;
    }

    var childCount = children.length;
    if (childCount === 0) return result;

    // ── Cap: max children count ───────────────────────────────────────────────
    if (childCount > FANOUT_CONFIG.maxChildren) {
      result.blocked_reason = 'FANOUT_MAX_CHILDREN:requested=' + childCount + ',max=' + FANOUT_CONFIG.maxChildren;
      return result;
    }

    // ── Cap: estimated per-request total cost (parent + children) ────────────
    var childEstTotal = children.reduce(function(s, c) {
      return s + (typeof c.estimatedCostUsd === 'number' ? c.estimatedCostUsd : FANOUT_CHILD_COST_EST);
    }, 0);
    var totalEstimated = parentEstimatedCostUsd + childEstTotal;
    if (totalEstimated > FANOUT_CONFIG.maxCostUsd) {
      result.blocked_reason = 'FANOUT_MAX_COST:est=$' + totalEstimated.toFixed(3) + ',max=$' + FANOUT_CONFIG.maxCostUsd;
      return result;
    }

    // ── Cap: remaining daily budget ───────────────────────────────────────────
    var dailyBudget = getAgentDailyBudget(agentId);
    var agentLedger = getLedgerForAgent(agentId);
    var spentToday  = agentLedger ? agentLedger.total_cost_usd : 0;
    var remaining   = Math.max(0, dailyBudget - spentToday);
    if (totalEstimated > remaining) {
      result.blocked_reason = 'FANOUT_DAILY_BUDGET:est=$' + totalEstimated.toFixed(3) + ',remaining=$' + remaining.toFixed(3);
      return result;
    }

    // ── Run children under concurrency cap ────────────────────────────────────
    var sem = createSemaphore(FANOUT_CONFIG.maxConcurrency);

    var tasks = children.map(function(child, idx) {
      return sem(async function() {
        var targetAgent = (typeof child.targetAgentId === 'string' && child.targetAgentId)
          ? child.targetAgentId : agentId;
        var childPrompt = (typeof child.prompt === 'string') ? child.prompt : '';
        var childMaxTok = (typeof child.maxTokens === 'number' && child.maxTokens > 0)
          ? child.maxTokens : 1024;

        try {
          var childResp = await withTimeout(
            client.messages.create({
              model:      HAIKU_MODEL,
              max_tokens: childMaxTok,
              // Lightweight system prompt for children — saves tokens, keeps cost low
              system:     'You are ' + targetAgent + ', a helpful AI assistant. Be concise.',
              messages:   [{ role: 'user', content: childPrompt }],
            }),
            FANOUT_CONFIG.perChildTimeoutMs
          );

          var childText = (Array.isArray(childResp.content) ? childResp.content : [])
            .filter(function(b) { return b.type === 'text'; })
            .map(function(b)    { return b.text; })
            .join('');
          var childCost = calculateCostUsd(childResp.usage, HAIKU_MODEL);

          // Record to target agent's ledger (child spend counts against target agent's daily budget)
          ledgerRecord(targetAgent, childCost, 0);
          result.total_child_cost_usd += childCost;
          result.executed++;

          console.log('[FANOUT] child[' + idx + '] agent=' + targetAgent +
            ' cost=' + childCost.toFixed(6) +
            ' in=' + (childResp.usage ? childResp.usage.input_tokens  : '?') +
            ' out=' + (childResp.usage ? childResp.usage.output_tokens : '?'));

          return {
            index:          idx,
            targetAgentId:  targetAgent,
            prompt_summary: childPrompt.slice(0, 100),
            response:       childText,
            cost_usd:       parseFloat(childCost.toFixed(6)),
            input_tokens:   (childResp.usage && childResp.usage.input_tokens)  || 0,
            output_tokens:  (childResp.usage && childResp.usage.output_tokens) || 0,
            status:         'ok',
          };
        } catch (e) {
          var isTimeout = (e.message === 'FANOUT_CHILD_TIMEOUT');
          console.error('[FANOUT] child[' + idx + '] agent=' + targetAgent + ' ' +
            (isTimeout ? 'TIMEOUT after ' + FANOUT_CONFIG.perChildTimeoutMs + 'ms' : 'ERROR: ' + e.message));
          return {
            index:          idx,
            targetAgentId:  targetAgent,
            prompt_summary: childPrompt.slice(0, 100),
            response:       null,
            error:          e.message,
            status:         isTimeout ? 'timeout' : 'error',
          };
        }
      });
    });

    result.children_results      = await Promise.all(tasks);
    result.total_child_cost_usd  = parseFloat(result.total_child_cost_usd.toFixed(6));
    return result;
  }


  // ── OC-027: Tool result summarisation (upgraded) ─────────────────────────
  // Eligible tools: web_search, read_vault, search_notion_tasks, read_notion_page
  // Controlled entirely by TOOL_RESULT_SUMMARISATION_ENABLED env flag.
  var SUMMARISE_TOOLS = new Set(["web_search", "read_vault", "search_notion_tasks", "read_notion_page"]);

  async function maybeSummariseToolResult(rawResult, toolName, taskContext) {
    taskContext = taskContext || {};
    var agentId = taskContext.agent || "unknown";

    // Gate 1: feature flag — bypass ALL summarisation if disabled
    if (!TOOL_RESULT_SUMMARISATION_ENABLED) return rawResult;

    // Gate 2: only eligible tools
    if (!SUMMARISE_TOOLS.has(toolName)) return rawResult;

    // Normalise to string for length + JSON checks
    var rawStr = typeof rawResult === "string" ? rawResult : JSON.stringify(rawResult);

    // Gate 3: short results pass through unchanged
    if (rawStr.length < TOOL_RESULT_SUMMARISATION_MIN_CHARS) return rawResult;

    // Gate 4: valid JSON objects pass through — used programmatically downstream
    try {
      var parsed = JSON.parse(rawStr);
      if (parsed && typeof parsed === "object") return rawResult;
    } catch (e) { /* not JSON — continue to summarise */ }

    // ── Raw result preservation ────────────────────────────────────────────
    var rawLogRef = "raw-" + agentId + "-" + toolName + "-" + Date.now();
    var rawLogDir  = "/opt/agent-router/logs";
    var rawLogPath = path.join(rawLogDir, "tool-result-raw.log");
    try {
      if (!fs.existsSync(rawLogDir)) fs.mkdirSync(rawLogDir, { recursive: true });
      var rawLogEntry = JSON.stringify({
        ts: new Date().toISOString(),
        agent: agentId,
        tool: toolName,
        rawResult: rawStr.slice(0, 50000),
        raw_result_ref: rawLogRef
      }) + "\n";
      fs.appendFileSync(rawLogPath, rawLogEntry);
    } catch (logErr) {
      console.error("[OC-027] raw log write error: " + logErr.message);
    }

    // ── Haiku summarisation with structured JSON output ─────────────────────
    var fallbackUsed = false;
    var compact;
    var maxHaikuTokens = Math.ceil(TOOL_RESULT_SUMMARISATION_MAX_OUTPUT_CHARS / 4);

    try {
      var summaryResp = await client.messages.create({
        model: TOOL_RESULT_SUMMARISATION_MODEL,
        max_tokens: maxHaikuTokens,
        messages: [{
          role: "user",
          content: "Summarise the following tool result. Return ONLY a JSON object with these fields:\n" +
            "- key_facts: array of the most important facts\n" +
            "- entities: array of names, companies, or identifiers mentioned\n" +
            "- numbers: array of key numbers, dates, or metrics\n" +
            "- urls: array of any URLs found\n" +
            "- actionable_takeaways: array of action-relevant findings\n" +
            "- omitted: array describing what content categories were removed\n\n" +
            "Return ONLY the JSON object, no markdown fences, no other text.\n\n" +
            "<tool_result>" + rawStr.slice(0, 20000) + "</tool_result>"
        }]
      });

      var summaryText = (Array.isArray(summaryResp.content) ? summaryResp.content : [])
        .filter(function(b) { return b.type === "text"; })
        .map(function(b)    { return b.text; })
        .join("");

      // Strip markdown fences if model wrapped in them anyway
      var cleanedText = summaryText.trim().replace(/^```json\n?/, "").replace(/\n?```$/, "");
      var preservedFields = JSON.parse(cleanedText);
      var omittedList = Array.isArray(preservedFields.omitted) ? preservedFields.omitted : [];
      delete preservedFields.omitted;

      compact = {
        tool: toolName,
        compressed: true,
        preserved_fields: preservedFields,
        omitted: omittedList,
        raw_result_ref: rawLogRef
      };

    } catch (e) {
      // Fallback: rule-based truncation — do NOT escalate to Sonnet
      fallbackUsed = true;
      console.error("[OC-027] Haiku summarisation failed for " + toolName + ": " + e.message + " — using truncation fallback");
      compact = rawStr.slice(0, TOOL_RESULT_SUMMARISATION_MAX_OUTPUT_CHARS) + "[truncated]";
    }

    var compactStr = typeof compact === "string" ? compact : JSON.stringify(compact);

    // ── Observability log ──────────────────────────────────────────────────
    console.log(JSON.stringify({
      event: "tool_result_summarised",
      agent: agentId,
      tool: toolName,
      raw_size_chars: rawStr.length,
      raw_size_est_tokens: Math.ceil(rawStr.length / 4),
      compressed_size_chars: compactStr.length,
      compressed_size_est_tokens: Math.ceil(compactStr.length / 4),
      compression_ratio: (rawStr.length / compactStr.length).toFixed(2),
      summarisation_model_used: TOOL_RESULT_SUMMARISATION_MODEL,
      summarisation_success: !fallbackUsed,
      fallback_used: fallbackUsed,
      estimated_tokens_saved: Math.ceil((rawStr.length - compactStr.length) / 4),
      raw_result_ref: rawLogRef
    }));

    return compact;
  }

  // ── CK-FLEET-COST-002: Sliding context compression ─────────────────────────
  // Compresses old conversation history into a digest when context exceeds 8000 tokens.
  async function compressConversationHistoryIfNeeded(conversationHistory, agentId) {
    var totalEst = conversationHistory.reduce(function(sum, m) {
      var text = typeof m.content === 'string' ? m.content
        : Array.isArray(m.content) ? m.content.map(function(b) { return typeof b === 'string' ? b : (b.text || b.content || JSON.stringify(b)); }).join('') 
        : JSON.stringify(m.content);
      return sum + Math.ceil(text.length / 4);
    }, 0);

    if (totalEst <= 8000) return conversationHistory;

    // Keep last 6 entries (3 tool rounds: assistant + user each)
    var KEEP_RECENT = 6;
    if (conversationHistory.length <= KEEP_RECENT) return conversationHistory;

    var olderMessages = conversationHistory.slice(0, conversationHistory.length - KEEP_RECENT);
    var recentMessages = conversationHistory.slice(conversationHistory.length - KEEP_RECENT);

    var olderText = olderMessages.map(function(m) {
      var role = m.role || 'unknown';
      var text = typeof m.content === 'string' ? m.content
        : Array.isArray(m.content) ? m.content.map(function(b) { return typeof b === 'string' ? b : (b.text || b.content || JSON.stringify(b)); }).join(' ')
        : JSON.stringify(m.content);
      return role + ': ' + text.slice(0, 500);
    }).join('\n');

    try {
      var digestResp = await client.messages.create({
        model: HAIKU_MODEL,
        max_tokens: 300,
        messages: [{
          role: 'user',
          content: 'Summarise this prior conversation history into a compact digest of 200 tokens or less. Preserve: the overall user goal, major completed steps, tool names used and key outcomes, any unresolved questions or pending actions. Remove: raw datasets, repeated tool output, verbose intermediate reasoning, duplicated context. Return only the digest.\n\n<history>' + olderText + '</history>'
        }]
      });
      var digest = (Array.isArray(digestResp.content) ? digestResp.content : [])
        .filter(function(b) { return b.type === 'text'; })
        .map(function(b) { return b.text; })
        .join('');
      var digestTokensEst = Math.ceil(digest.length / 4);
      console.log(JSON.stringify({ event: 'context_compressed', agent: agentId, prior_context_tokens_est: totalEst, digest_tokens_est: digestTokensEst, preserved_recent_rounds: 3 }));
      costAlerts.costEventAlert('context_compressed', { agent: agentId, prior_context_tokens_est: totalEst, digest_tokens_est: digestTokensEst });
      var digestMsg = { role: 'user', content: '[HISTORY DIGEST] ' + digest };
      return [digestMsg].concat(recentMessages);
    } catch (e) {
      console.error('[CK-FLEET-COST-002] compressConversationHistoryIfNeeded error: ' + e.message);
      return conversationHistory; // fail open
    }
  }

  return {
    BUDGET_CONFIG,
    TIER_CONFIG,
    GLOBAL_DAILY_CAP,
    getAgentTier,
    getAgentDailyBudget,
    setAgentBudget,
    getAgentMaxToolRounds, // OC-030: reads from fleet-execution-policy.json
    buildBlockedReceipt,
    executeFanout,
    maybeSummariseToolResult,
    compressConversationHistoryIfNeeded,
  };
};
