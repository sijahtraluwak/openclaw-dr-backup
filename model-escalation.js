// ── CK-MODEL-FLEET-001: Task-Level-Only Escalation (Haiku → Sonnet) ──────────
// Policy: /root/rag/MODEL_POLICY.md
//
// Escalation is ONLY permitted when the task itself contains one of these
// explicit triggers. Runtime signals (short response, refusals, tool failures)
// are NOT valid escalation triggers under this policy.
//
// PERMITTED TRIGGERS:
//   1. Task title or description contains [SONNET_REQUIRED]
//   2. task_type = long_form_content AND estimated_tokens > 4000
//   3. task_type = multi_language_translation AND language_count >= 4
//   4. task_type = complex_legal_or_financial_document
//
// All other escalation is prohibited. When in doubt: Haiku.

const SONNET_MODEL = "claude-sonnet-4-6";
const HAIKU_MODEL = "claude-haiku-4-5-20251001";

// The only permitted explicit escalation marker — must appear in the TASK ITSELF
const ESCALATION_MARKER = "[SONNET_REQUIRED]";

/**
 * Check if a task qualifies for Sonnet escalation under CK-MODEL-FLEET-001.
 *
 * @param {object} opts
 * @param {string} opts.agentId          - Agent name
 * @param {string} opts.modelUsed        - Model currently assigned to this agent
 * @param {string} opts.taskTitle        - Task title from Notion (or equivalent)
 * @param {string} opts.taskDescription  - Task body/description
 * @param {string} opts.taskType         - Optional task_type field
 * @param {number} opts.estimatedTokens  - Estimated output tokens (if known)
 * @param {number} opts.languageCount    - Number of languages (for translation tasks)
 * @returns {{ shouldEscalate: boolean, reason: string }}
 */
function shouldEscalate({ agentId, modelUsed, taskTitle, taskDescription, taskType, estimatedTokens, languageCount }) {
  // Guard: only evaluate escalation from Haiku
  if (!modelUsed || !modelUsed.includes("haiku")) {
    return { shouldEscalate: false, reason: "not-haiku" };
  }

  const title = (taskTitle || "").trim();
  const desc = (taskDescription || "").trim();
  const combined = title + " " + desc;
  const type = (taskType || "").toLowerCase().replace(/[\s-]/g, "_");

  // Trigger 1: Explicit [SONNET_REQUIRED] marker in task title or description
  if (combined.includes(ESCALATION_MARKER)) {
    return { shouldEscalate: true, reason: "trigger:SONNET_REQUIRED" };
  }

  // Trigger 2: long_form_content with substantial token estimate
  if (type === "long_form_content" && estimatedTokens > 4000) {
    return { shouldEscalate: true, reason: `trigger:long_form_content:${estimatedTokens}tokens` };
  }

  // Trigger 3: multi_language_translation with 4+ languages
  if (type === "multi_language_translation" && languageCount >= 4) {
    return { shouldEscalate: true, reason: `trigger:multi_language_translation:${languageCount}languages` };
  }

  // Trigger 4: complex legal or financial document
  if (type === "complex_legal_or_financial_document") {
    return { shouldEscalate: true, reason: "trigger:complex_legal_or_financial_document" };
  }

  // Everything else: Haiku. Always.
  return { shouldEscalate: false, reason: "policy:haiku-default" };
}

/**
 * Log an escalation event for monitoring.
 */
function logEscalation(agentId, reason, haikuCost, sonnetCost) {
  const entry = {
    ts: new Date().toISOString(),
    agent: agentId,
    reason,
    policy: "CK-MODEL-FLEET-001",
    haiku_cost_usd: haikuCost,
    sonnet_cost_usd: sonnetCost,
    total_cost_usd: haikuCost + sonnetCost,
  };
  console.log(`[CK-MODEL-FLEET-001] ESCALATION: ${agentId} Haiku→Sonnet reason=${reason} haiku=$${haikuCost.toFixed(4)} sonnet=$${sonnetCost.toFixed(4)}`);

  const fs = require("fs");
  const logDir = "/root/openclaw/logs";
  const logFile = `${logDir}/model-escalations.jsonl`;
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(logFile, JSON.stringify(entry) + "\n");
  } catch (e) {
    console.error("[CK-MODEL-FLEET-001] escalation log write failed:", e.message);
  }
}

module.exports = {
  shouldEscalate,
  logEscalation,
  SONNET_MODEL,
  HAIKU_MODEL,
  ESCALATION_MARKER,
};
