// /Users/chrisransford/Desktop/OpenClaw26/services/agent-router/contextCompactor.js
const MAX_TURNS = 10;

function compactThread(messages, checkpoint) {
  if (messages.length <= MAX_TURNS) return messages;

  const dropped = messages.length - MAX_TURNS;
  const recent = messages.slice(-MAX_TURNS);

  const cp = checkpoint || {};
  const stateHeader = {
    role: 'user',
    content: `[SYSTEM: Thread compacted — ${dropped} older turns omitted. Resuming from durable checkpoint.]

Task ID      : ${cp.task_id || 'unknown'}
Project      : ${cp.project || 'unknown'}
Stage        : ${cp.current_stage || 'unknown'}
Last Done    : ${cp.last_completed || 'unknown'}
Next Action  : ${cp.next_action || 'continue'}
Output Link  : ${cp.output_link || 'not yet written'}

Work Summary:
${cp.output_summary || '(no summary in checkpoint)'}

DO NOT re-run intake. Resume from the state above.`
  };

  return [stateHeader, ...recent];
}

function detectScopeViolation(messages, memoryScope) {
  if (!memoryScope) return [];
  // Build forbidden list: any project keyword that is NOT the current scope
  const knownScopes = ['myprivacytool', 'fractalhomes', 'chrisransford', 'openclaw',
    'lifescan', 'nowtrax', 'rusutsu', 'saletool', 'theargame', 'brainintuition'];
  const forbidden = knownScopes.filter(s => s !== memoryScope.toLowerCase());

  const violations = [];
  for (const msg of messages) {
    const contentStr = Array.isArray(msg.content)
      ? msg.content.filter(b => b && b.type === 'text').map(b => b.text || '').join(' ')
      : (msg.content || '');
    const lower = contentStr.toLowerCase();
    for (const f of forbidden) {
      if (lower.includes(f)) {
        violations.push({ forbidden: f, role: msg.role, snippet: contentStr.slice(0, 120) });
      }
    }
  }
  return violations;
}

// Legacy: parse [CHECKPOINT: ...] tags from agent responses (secondary signal)
function parseCheckpointTag(responseText) {
  const match = responseText.match(/\[CHECKPOINT:\s*([^\]]+)\]/);
  if (!match) return null;

  const raw = match[1];
  const get = (key) => {
    const m = raw.match(new RegExp(`${key}:\\s*([^|\\]]+)`));
    return m ? m[1].trim() : '';
  };
  const getJson = (key) => {
    try { return JSON.parse(get(key)); } catch { return get(key).split(',').map(s => s.trim()).filter(Boolean); }
  };

  return {
    current_stage:  get('') || raw.split('|')[0].trim(),
    last_completed: get('last_step'),
    next_action:    get('next'),
    output_summary: get('summary'),
    // Legacy fields kept for backward compat
    checkpoint_label:   get('') || raw.split('|')[0].trim(),
    last_step:          get('last_step'),
    sources:            getJson('sources'),
    competitors:        getJson('competitors'),
    deliverable_target: get('deliverable')
  };
}

// Router-driven extraction: pull stage/action/summary from LLM response text
function extractCheckpointFromResponse(replyText, existingCheckpoint) {
  if (!replyText) return null;

  const cp = existingCheckpoint || {};

  // Extract next action hint: look for "Next:" or "Next step:" patterns
  const nextMatch = replyText.match(/(?:next(?:\s+step)?|will now|proceeding to)[:\s]+([^\n.]{10,120})/i);
  const next_action = nextMatch ? nextMatch[1].trim() : cp.next_action || '';

  // Extract completed work: look for "Completed:" or "Done:" patterns
  const doneMatch = replyText.match(/(?:completed?|finished?|done)[:\s]+([^\n.]{10,120})/i);
  const last_completed = doneMatch ? doneMatch[1].trim() : cp.last_completed || '';

  // Summarize output: take first 1800 chars of substantive content
  // (skip short filler responses < 200 chars)
  const output_summary = replyText.length > 200
    ? replyText.slice(0, 1800).replace(/\s+/g, ' ').trim()
    : cp.output_summary || '';

  // Check for legacy [CHECKPOINT:] tag — takes precedence if present
  const tagged = parseCheckpointTag(replyText);
  if (tagged) {
    return {
      current_stage:  tagged.current_stage || cp.current_stage || '',
      last_completed: tagged.last_completed || last_completed,
      next_action:    tagged.next_action || next_action,
      output_summary: tagged.output_summary || output_summary
    };
  }

  // Only return extracted data if something meaningful was found
  if (!last_completed && !next_action && output_summary === (cp.output_summary || '')) return null;

  return { current_stage: cp.current_stage || '', last_completed, next_action, output_summary };
}

module.exports = { compactThread, detectScopeViolation, parseCheckpointTag, extractCheckpointFromResponse };
