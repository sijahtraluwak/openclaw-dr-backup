// FLEET-TASK-V4.2 Validator — soft-warn pre-write hook
// 11 rules matching fleet/protocols/validate_task.py
// Returns { valid, warnings[], rule_id? }

const yaml = require("js-yaml");

const BLACKLIST = ["tbd", "see previous", "see above", "see notion"];
const MEASURABILITY_TOKENS = [
  "passes", "rejects", "returns", "equals", "matches", "contains",
  "creates", "deletes", "updates", "sends", "receives", "logs",
  "raises", "accepts", "succeeds", "fails", "completes", "triggers",
  ">=", "<=", ">", "<", "==", "!=", "≥", "≤",
  "within", "under", "over", "at least", "at most", "exactly",
  "100%", "95%", "zero", "no errors", "no failures"
];
const VALUE_AXES = ["money", "time_saved", "quality_delta", "technical", "benefit"];

function stripInWordPeriods(text) {
  return text.replace(/(\w)\.(\w)/g, "$1$2");
}

// ── Deadline normaliser ──────────────────────────────────────────────────────
// Converts natural-language deadline expressions to ISO-8601 (YYYY-MM-DD).
// "today", "tomorrow", "eod", "eow", "end of week", "next week" are all handled.
// Anything not recognised is returned unchanged so the validator can reject it normally.
function normalizeDeadline(raw) {
  const lower = raw.toLowerCase().trim();
  if (!lower || lower === 'none') return raw;

  const pad = n => String(n).padStart(2, '0');
  const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const now   = new Date();

  if (lower === 'today' || lower === 'eod' || /^end[- ]of[- ]day$/i.test(lower)) {
    return toISO(now);
  }
  if (lower === 'tomorrow') {
    const d = new Date(now); d.setDate(d.getDate() + 1); return toISO(d);
  }
  if (lower === 'eow' || /^end[- ]of[- ]week$/i.test(lower)) {
    const d = new Date(now);
    const daysToFriday = ((5 - d.getDay()) + 7) % 7 || 7;
    d.setDate(d.getDate() + daysToFriday);
    return toISO(d);
  }
  if (/^next[- ]week$/i.test(lower)) {
    const d = new Date(now); d.setDate(d.getDate() + 7); return toISO(d);
  }
  return raw; // unrecognised — return unchanged so Rule 7 can still reject it
}

function validate(yamlText) {
  const warnings = [];

  // Rule 1: YAML parses
  let doc;
  try {
    doc = yaml.load(yamlText);
  } catch (e) {
    return { valid: false, warnings: [{ rule: 1, message: "YAML parse error: " + e.message }] };
  }
  if (!doc || typeof doc !== "object") {
    return { valid: false, warnings: [{ rule: 1, message: "YAML did not produce an object" }] };
  }

  // Rule 2: background <= 400 chars
  const bg = doc?.project?.background || "";
  if (bg.length > 400) {
    warnings.push({ rule: 2, message: `background is ${bg.length} chars (max 400)` });
  }

  // Rule 3: goal <= 200 chars, one sentence (one . or ?)
  const goal = doc?.task?.goal || "";
  if (goal.length > 200) {
    warnings.push({ rule: 3, message: `goal is ${goal.length} chars (max 200)` });
  }
  const stripped = stripInWordPeriods(goal);
  const sentenceEnders = (stripped.match(/[.?]/g) || []).length;
  if (sentenceEnders > 1) {
    warnings.push({ rule: 3, message: `goal has ${sentenceEnders} sentence-ending punctuation marks (max 1)` });
  }

  // Rule 4: >= 1 of 5 value axes non-"n/a"
  const value = doc?.value || {};
  const nonNa = VALUE_AXES.filter(k => {
    const v = String(value[k] || "").trim().toLowerCase();
    return v && v !== "n/a";
  });
  if (nonNa.length === 0) {
    warnings.push({ rule: 4, message: "All 5 value axes are n/a — at least 1 must be substantive" });
  }

  // Rule 5: trace_url required if error is set
  const error = doc?.evidence?.error || "";
  const traceUrl = doc?.evidence?.trace_url || "";
  if (error && error.toLowerCase() !== "n/a" && (!traceUrl || traceUrl.toLowerCase() === "n/a")) {
    warnings.push({ rule: 5, message: "error is set but trace_url is missing/n/a" });
  }

  // Rule 6: blacklist
  const fullText = JSON.stringify(doc).toLowerCase();
  for (const term of BLACKLIST) {
    if (fullText.includes(term)) {
      warnings.push({ rule: 6, message: `Blacklisted phrase found: "${term}"` });
    }
  }

  // Rule 7: deadline is ISO-8601 or "none"
  // normalizeDeadline converts common natural-language dates to ISO-8601 before validation.
  const _rawDeadline = String(doc?.identity?.deadline || "").trim();
  const deadline = _rawDeadline ? normalizeDeadline(_rawDeadline) : "";
  if (_rawDeadline && deadline !== _rawDeadline) {
    console.log(`[FLEET-TASK-V4.2] deadline normalized: "${_rawDeadline}" → "${deadline}"`);
  }
  if (deadline) {
    const lower = deadline.toLowerCase();
    if (lower !== "none" && isNaN(Date.parse(deadline))) {
      warnings.push({ rule: 7, message: `deadline "${deadline}" is not ISO-8601 or "none"` });
    }
  }

  // Rule 8: acceptance_criteria measurability
  const ac = doc?.task?.acceptance_criteria || [];
  if (Array.isArray(ac) && ac.length > 0) {
    for (const criterion of ac) {
      const cLower = String(criterion).toLowerCase();
      const hasMeasurable = MEASURABILITY_TOKENS.some(t => cLower.includes(t));
      if (!hasMeasurable) {
        warnings.push({ rule: 8, message: `AC not measurable: "${String(criterion).substring(0, 60)}..."` });
      }
    }
  }

  // Rule 9: token budget <= 1500 (rough: 1 token ≈ 4 chars)
  const tokenEst = Math.ceil(yamlText.length / 4);
  if (tokenEst > 1500) {
    warnings.push({ rule: 9, message: `Estimated ${tokenEst} tokens (max 1500)` });
  }

  // Rule 10: lazy-ticket guard (>2 n/a in value AND background < 100 chars)
  const naCount = VALUE_AXES.filter(k => {
    const v = String(value[k] || "").trim().toLowerCase();
    return !v || v === "n/a";
  }).length;
  if (naCount > 2 && bg.length < 100) {
    warnings.push({ rule: 10, message: `Lazy ticket: ${naCount}/5 value axes are n/a and background is only ${bg.length} chars` });
  }

  // Rule 11: env=prod requires rollback_plan
  const env = String(doc?.task?.scope?.env || "").toLowerCase();
  const rollback = (doc?.investigation?.rollback_plan || "").trim();
  if (env === "prod" && !rollback) {
    warnings.push({ rule: 11, message: "env=prod but rollback_plan is empty" });
  }

  // ── Escalation variant rules (apply when task ID contains -ESC-) ────────
  const taskId = String(doc?.identity?.id || "");
  if (/-ESC-\d+$/.test(taskId)) {
    // ESC-R1: owner must be ClaudeKing
    const owner = String(doc?.identity?.to || "").trim();
    if (owner.toLowerCase() !== "claudeking" && owner !== "@ClaudeKing") {
      warnings.push({ rule: "ESC-1", message: `Escalation task owner must be ClaudeKing, got "${owner}"` });
    }

    // ESC-R2: path_forward.decisions_needed must be non-empty (the question for CK)
    const decisions = doc?.path_forward?.decisions_needed || [];
    if (!Array.isArray(decisions) || decisions.length === 0 || !String(decisions[0]).trim()) {
      warnings.push({ rule: "ESC-2", message: "Escalation task must have at least one entry in path_forward.decisions_needed (the question for CK)" });
    }

    // ESC-R3: investigation.tried must have >= 3 entries
    const tried = doc?.investigation?.tried || [];
    if (!Array.isArray(tried) || tried.length < 3) {
      warnings.push({ rule: "ESC-3", message: `Escalation task must have >= 3 attempt entries in investigation.tried, found ${tried.length}` });
    } else {
      // ESC-R4: entries 2+ must have why_different (stored as a note appended to result)
      // Convention: result field should contain "Why different: ..." for attempts 2+
      for (let i = 1; i < tried.length; i++) {
        const resultText = String(tried[i].result || "").toLowerCase();
        if (!resultText.includes("why different") && !resultText.includes("why_different")) {
          warnings.push({ rule: "ESC-4", message: `investigation.tried[${i}] (attempt ${i + 1}) missing why_different justification in result field` });
        }
      }
    }

    // ESC-R5: investigation.reproduction should describe exact blocker (>= 30 chars)
    const repro = String(doc?.investigation?.reproduction || "").trim();
    if (repro.length < 30) {
      warnings.push({ rule: "ESC-5", message: `Escalation task investigation.reproduction (exact blocker) is too short: ${repro.length} chars (min 30)` });
    }
  }

  return { valid: true, warnings };
}

function extractYamlBlock(text) {
  if (!text) return null;
  // Look for fleet_task: V4.2 in a fenced code block or raw text
  const fencedMatch = text.match(/```ya?ml?\s*\n([\s\S]*?fleet_task:\s*V4[\s\S]*?)```/);
  if (fencedMatch) return fencedMatch[1];
  // Raw YAML starting with fleet_task
  const rawMatch = text.match(/(fleet_task:\s*V4[\s\S]*)/);
  if (rawMatch) return rawMatch[1];
  return null;
}

module.exports = { validate, extractYamlBlock, normalizeDeadline };
