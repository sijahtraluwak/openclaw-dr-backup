/**
 * Risk Classifier
 * Classifies execution requests as LOW_RISK (auto-execute) or HIGH_RISK (queue)
 */

/**
 * Classify action risk level
 * @param {string} action - Action name
 * @param {string} target - Target destination
 * @returns {object} { riskLevel: 'LOW' | 'HIGH', reason: string }
 */
function classify(action, target) {
  if (!action) {
    return { riskLevel: 'UNKNOWN', reason: 'NO_ACTION' };
  }

  const act = action.toLowerCase().trim();

  // LOW_RISK: Safe read operations
  if (act === 'notion_read') {
    return { riskLevel: 'LOW', reason: 'NOTION_READ_SAFE' };
  }

  // LOW_RISK: Safe messaging
  if (act === 'slack_post' || act === 'slack_message') {
    return { riskLevel: 'LOW', reason: 'SLACK_MESSAGING' };
  }

  // HIGH_RISK: Shell execution
  if (act.includes('shell') || act.includes('ssh') || act.includes('bash')) {
    return { riskLevel: 'HIGH', reason: 'SHELL_EXECUTION' };
  }

  // HIGH_RISK: File write
  if (act.includes('file_write') || act.includes('write_file')) {
    return { riskLevel: 'HIGH', reason: 'FILE_WRITE' };
  }

  // HIGH_RISK: Service control
  if (act.includes('service_') || act.includes('restart') || act.includes('deploy')) {
    return { riskLevel: 'HIGH', reason: 'SERVICE_CONTROL' };
  }

  // HIGH_RISK: External API calls
  if (act.includes('http_call') || act.includes('api_call')) {
    // Check if target is external
    if (target && (target.includes('http://') || target.includes('https://'))) {
      if (!target.includes('localhost') && !target.includes('127.0.0.1')) {
        return { riskLevel: 'HIGH', reason: 'EXTERNAL_API_CALL' };
      }
    }
    return { riskLevel: 'LOW', reason: 'INTERNAL_API_CALL' };
  }

  // HIGH_RISK: Create/delete operations
  if (act.includes('create') || act.includes('delete') || act.includes('drop')) {
    if (act.includes('notion_create_page')) {
      return { riskLevel: 'LOW', reason: 'NOTION_CREATE_PAGE_SAFE' };
    }
    return { riskLevel: 'HIGH', reason: 'DESTRUCTIVE_OPERATION' };
  }

  // Default: MEDIUM/HIGH for unknown actions
  return { riskLevel: 'HIGH', reason: 'UNKNOWN_ACTION' };
}

module.exports = { classify };
