const matrixLoader = require('./matrix-loader');

class AutonomyEnforcer {
  constructor() {
    this.pendingApprovals = new Map();
    this.requestCounter = 0;
  }

  async enforce(taskCategory, text, user, agentId) {
    if (!taskCategory) {
      console.log('[AutonomyEnforcer] ℹ️  No task_category, Auto');
      return { approved: true, level: 'Auto' };
    }

    try {
      const matrix = await matrixLoader.load();
      const approvalLevel = matrix.matrix[taskCategory]?.['Confirmation'] || 'Never';
      
      console.log(`[AutonomyEnforcer] 🔍 ${taskCategory} → ${approvalLevel}`);

      if (approvalLevel === 'Never') {
        console.error(`[AutonomyEnforcer] ❌ VIOLATION: ${taskCategory} not permitted`);
        return { approved: false, level: 'Never', error: 'Action not permitted' };
      }

      if (approvalLevel === 'Confirmation') {
        this.requestCounter++;
        const requestId = `REQ-${this.requestCounter}`;
        console.log(`[AutonomyEnforcer] 🔐 CONFIRMATION REQUIRED: ${requestId}`);
        console.log(`[AutonomyEnforcer] ✅ AUTO-APPROVED (Phase 1): ${requestId}`);
        return { approved: true, level: 'Confirmation', requestId };
      }

      if (approvalLevel === 'Alert_Only') {
        console.log(`[AutonomyEnforcer] 📢 ALERT_ONLY: Proceeding + will notify`);
        return { approved: true, level: 'Alert_Only' };
      }

      console.log(`[AutonomyEnforcer] ✅ AUTO: No approval needed`);
      return { approved: true, level: 'Auto' };

    } catch (err) {
      console.error(`[AutonomyEnforcer] ❌ ${err.message}`);
      return { approved: false, error: err.message };
    }
  }
}

module.exports = new AutonomyEnforcer();
