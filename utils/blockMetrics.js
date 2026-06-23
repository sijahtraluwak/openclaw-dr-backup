/**
 * Block Metrics
 * Tracks and reports execution request metrics
 */

const fs = require('fs');

const LOG_FILE = '/var/log/agent-router.log';

/**
 * Log an execution request event
 * @param {string} agentId - Agent ID
 * @param {string} action - Action name
 * @param {string} status - Status (EXECUTED, QUEUED, BLOCKED, ERROR)
 * @param {object} details - Additional details
 */
function logExecution(agentId, action, status, details = '') {
  const timestamp = new Date().toISOString().replace('T', ' ').replace('Z', '').split('.')[0];
  const detail = typeof details === 'object' ? JSON.stringify(details) : details;
  const logEntry = `[${timestamp}] EXECUTION_REQUEST | AGENT=${agentId} | ACTION=${action} | STATUS=${status} | DETAILS=${detail}\n`;
  
  try {
    fs.appendFileSync(LOG_FILE, logEntry, 'utf8');
  } catch (err) {
    console.error('[blockMetrics] Logging error:', err.message);
  }
}

/**
 * Log a validation step
 * @param {string} validatorName - Validator name (manifest, scope, risk)
 * @param {string} agentId - Agent ID
 * @param {string} action - Action name
 * @param {string} target - Target
 * @param {boolean} valid - Validation result
 * @param {string} reason - Validation reason
 */
function logValidation(validatorName, agentId, action, target, valid, reason) {
  const timestamp = new Date().toISOString().replace('T', ' ').replace('Z', '').split('.')[0];
  const status = valid ? 'VALID' : 'INVALID';
  let logEntry = `[${timestamp}] VALIDATOR=${validatorName} | AGENT=${agentId} | ACTION=${action}`;
  if (target) logEntry += ` | TARGET=${target}`;
  logEntry += ` | VALID=${status} | REASON=${reason}\n`;
  
  try {
    fs.appendFileSync(LOG_FILE, logEntry, 'utf8');
  } catch (err) {
    console.error('[blockMetrics] Validation logging error:', err.message);
  }
}

/**
 * Log a risk classification
 * @param {string} action - Action name
 * @param {string} target - Target
 * @param {string} riskLevel - Risk level (LOW, HIGH)
 * @param {string} reason - Classification reason
 */
function logRiskClassification(action, target, riskLevel, reason) {
  const timestamp = new Date().toISOString().replace('T', ' ').replace('Z', '').split('.')[0];
  const logEntry = `[${timestamp}] CLASSIFIER=risk | ACTION=${action} | TARGET=${target || 'N/A'} | RISK=${riskLevel} | REASON=${reason}\n`;
  
  try {
    fs.appendFileSync(LOG_FILE, logEntry, 'utf8');
  } catch (err) {
    console.error('[blockMetrics] Risk logging error:', err.message);
  }
}

module.exports = { logExecution, logValidation, logRiskClassification };
