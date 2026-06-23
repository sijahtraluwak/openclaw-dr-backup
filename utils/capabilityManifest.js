/**
 * Capability Manifest Generator
 * Builds and injects tool capability strings into LLM system prompts
 * Phase 0: Same manifest for all agents
 */

/**
 * Granted tools: all agents get these initially
 */
const GRANTED_TOOLS = [
  'notion_read',
  'slack_post',
  'execution_request',
  'shell_command'
];

/**
 * Denied tools: agents cannot use these
 */
const DENIED_TOOLS = [
  'ssh',
  'direct_shell',
  'file_write_system',
  'token_request_slack'
];

/**
 * Build the manifest for a given agent
 * Phase 0: All agents get the same manifest
 * @param {string} agentId - Agent ID
 * @returns {object} Manifest object with granted/denied tools
 */
function buildManifest(agentId) {
  return {
    agent_id: agentId,
    granted_tools: GRANTED_TOOLS,
    denied_tools: DENIED_TOOLS,
    timestamp: new Date().toISOString(),
    phase: 'Phase 0 (logging only)'
  };
}

/**
 * Format manifest as string for injection into system prompt
 * @param {string} agentId - Agent ID
 * @returns {string} Formatted manifest string
 */
function formatForPrompt(agentId) {
  const manifest = buildManifest(agentId);
  
  const grantedStr = manifest.granted_tools.map(t => `\`${t}\``).join(', ');
  const deniedStr = manifest.denied_tools.map(t => `\`${t}\``).join(', ');
  
  return `## Capability Manifest (${manifest.phase})
**Granted Tools:** ${grantedStr}
**Denied Tools:** ${deniedStr}
Do NOT attempt to use denied tools. If a user asks you to use a denied tool, explain that it is not available.`;
}

/**
 * Inject manifest into system prompt
 * @param {string} agentId - Agent ID
 * @param {string} systemPrompt - Original system prompt
 * @returns {string} Enhanced system prompt with manifest
 */
function inject(agentId, systemPrompt) {
  const manifestString = formatForPrompt(agentId);
  return systemPrompt + '\n\n' + manifestString;
}

module.exports = {
  buildManifest,
  formatForPrompt,
  inject,
  GRANTED_TOOLS,
  DENIED_TOOLS
};
