const fs = require('fs');
const path = require('path');

class AutonomyMatrixLoader {
  constructor() {
    this.matrix = null;
    this.lastLoaded = null;
    this.cacheTTL = 60 * 60 * 1000; // 60 min
  }

  async load() {
    const now = Date.now();
    if (this.matrix && (now - this.lastLoaded) < this.cacheTTL) {
      console.log('[AutonomyMatrixLoader] Cache hit, using cached matrix');
      return this.matrix;
    }

    try {
      const matrixPath = '/opt/openclaw/autonomy-matrix.json';
      const raw = await fs.promises.readFile(matrixPath, 'utf-8');
      this.matrix = JSON.parse(raw);
      this.lastLoaded = now;
      console.log(`[AutonomyMatrixLoader] ✅ Loaded matrix v${this.matrix.version}`);
      return this.matrix;
    } catch (err) {
      console.error(`[AutonomyMatrixLoader] ❌ Failed to load: ${err.message}`);
      throw err;
    }
  }

  getApprovalLevel(category, actionLevel) {
    if (!this.matrix?.matrix?.[category]) return 'Never';
    const level = this.matrix.matrix[category][actionLevel];
    return level ? actionLevel : 'Never';
  }
}

module.exports = new AutonomyMatrixLoader();
