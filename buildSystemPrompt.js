// /Users/chrisransford/Desktop/OpenClaw26/services/agent-router/buildSystemPrompt.js
// Builds checkpoint-hydrated system prompts for any agent, not just LifeScan.
const { readCheckpoint } = require('./checkpoint');

function buildScopeGate(project, memoryScope) {
  if (!project) return '';
  return `
╔══════════════════════════════════════╗
║     ACTIVE PROJECT SCOPE LOCK        ║
╚══════════════════════════════════════╝
Active project : ${project}
Memory scope   : ${memoryScope || project.toLowerCase()}
Rule: If you detect context referencing a different project, say:
  "SCOPE VIOLATION DETECTED — ignoring contaminated context."
Then continue with ${project} only. Never build on work from another project thread.
`;
}

async function buildSystemPrompt(task_id, baseSoulPrompt) {
  if (!task_id) return baseSoulPrompt;

  const checkpoint = await readCheckpoint(task_id);

  if (!checkpoint) {
    return `${baseSoulPrompt}
╔══════════════════════════════════════╗
║     NO CHECKPOINT FOUND              ║
╚══════════════════════════════════════╝
Task ID: ${task_id} — no prior checkpoint exists. This is a fresh start.
Begin work normally. When you complete a meaningful step, the system will checkpoint your progress automatically.
`;
  }

  const scopeGate = buildScopeGate(checkpoint.project, checkpoint.memory_scope);
  const staleWarning = (() => {
    if (!checkpoint.updated_at) return '';
    const ageMs = Date.now() - new Date(checkpoint.updated_at).getTime();
    const ageHours = ageMs / (1000 * 60 * 60);
    return ageHours > 24 ? '\n⚠️  WARNING: Checkpoint is >24h old — verify state is still current before continuing.\n' : '';
  })();

  return `${baseSoulPrompt}${scopeGate}
╔══════════════════════════════════════╗
║     TASK CHECKPOINT — RESUME         ║
╚══════════════════════════════════════╝
Task ID        : ${checkpoint.task_id}
Project        : ${checkpoint.project}
Agent          : ${checkpoint.agent_id}
Current Stage  : ${checkpoint.current_stage}
Last Completed : ${checkpoint.last_completed}
Next Action    : ${checkpoint.next_action}
Output Link    : ${checkpoint.output_link || '(not yet written)'}
Status         : ${checkpoint.status}
Updated        : ${checkpoint.updated_at}
${staleWarning}
Work Summary (last checkpoint):
${checkpoint.output_summary || '(none recorded)'}
══════════════════════════════════════
DO NOT run intake questions. Resume immediately from the state above.
Your next action is: ${checkpoint.next_action || 'continue from last completed step'}
`;
}

module.exports = { buildSystemPrompt };
