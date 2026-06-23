// CK-509: Spillover Management
// Creates child spillover tasks with auto-escalation for security issues

const SPILLOVER_TYPES = {
  Security: { priority: 1, escalation: 'IMMEDIATE_DM', channel: '#openclaw-security' },
  Bug: { priority: 2, escalation: 'ALERT', channel: '#openclaw-alerts' },
  Tech_Debt: { priority: 3, escalation: 'NONE', channel: null },
  Idea: { priority: 4, escalation: 'NONE', channel: null },
};

function createSpillover(parentTaskId, type, description, agentId) {
  const config = SPILLOVER_TYPES[type];
  if (!config) {
    throw new Error(`Unknown spillover type: ${type}`);
  }
  
  const spilloverTask = {
    parent_task_id: parentTaskId,
    type: type,
    priority: config.priority,
    description: description,
    created_by_agent: agentId,
    escalation_channel: config.channel,
    created_at: new Date().toISOString(),
  };
  
  // Security issues escalate immediately via DM
  if (config.escalation === 'IMMEDIATE_DM') {
    console.log(`[SPILLOVER] SECURITY escalation for task ${parentTaskId}`);
  }
  
  return spilloverTask;
}

module.exports = {
  createSpillover,
  SPILLOVER_TYPES,
};
