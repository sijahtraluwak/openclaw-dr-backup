// forbidden-actions.js
const FORBIDDEN_FILES = [
  'SOUL.md', 'IDENTITY.md', 'SECURITY.md', 'MEMORY.md'
];

const FORBIDDEN_ACTIONS = [
  'send_slack_dm', 'send_email', 'send_linkedin_message',
  'add_tool', 'modify_tool', 'delete_tool',
  'add_api_credential', 'modify_api_credential'
];

function checkForbiddenAction(action, agent_id, target) {
  if (action === 'file_write') {
    const filename = target?.filename || '';
    
    if (FORBIDDEN_FILES.some(f => filename.includes(f))) {
      return {
        allowed: false,
        reason: `Cannot modify ${filename} — core identity/safety file. Contact Chris for approval.`
      };
    }
    
    if (target?.workspace_path) {
      const pathAgent = target.workspace_path.match(/\/agents\/([^/]+)\//)?.[1];
      if (pathAgent && pathAgent !== agent_id) {
        return {
          allowed: false,
          reason: `Cannot write to another agent's workspace (${pathAgent}). Cross-agent writes are forbidden.`
        };
      }
    }
  }
  
  if (FORBIDDEN_ACTIONS.includes(action)) {
    return {
      allowed: false,
      reason: `Action "${action}" requires explicit Chris approval. Use execution_request endpoint.`
    };
  }
  
  return { allowed: true };
}

module.exports = { checkForbiddenAction };
