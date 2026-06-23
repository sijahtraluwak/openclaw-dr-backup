/**
 * Log Rotation Script
 * Archives /var/log/agent-router.log daily
 * Keeps last 7 days, deletes older files
 * Runs via PM2 cron
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const SOURCE_LOG = '/var/log/agent-router.log';
const LOG_DIR = '/var/log';
const ROTATION_LOG = '/var/log/agent-router-rotation.log';
const RETENTION_DAYS = 7;

function logRotation(message, level = 'INFO') {
  const timestamp = new Date().toISOString();
  const entry = `[${timestamp.replace('T', ' ').replace('Z', '')}] ${level} | ${message}\n`;

  try {
    fs.appendFileSync(ROTATION_LOG, entry, 'utf8');
    console.log(entry.trim());
  } catch (err) {
    console.error(`Failed to log rotation event: ${err.message}`);
  }
}

/**
 * Rotate logs: archive current log, delete old archives
 */
function rotateAgentRouterLogs() {
  try {
    // Check if source log exists
    if (!fs.existsSync(SOURCE_LOG)) {
      logRotation(`Source log does not exist: ${SOURCE_LOG}`, 'WARN');
      return;
    }

    const stats = fs.statSync(SOURCE_LOG);
    const sizeMB = (stats.size / 1024 / 1024).toFixed(2);

    logRotation(`Starting log rotation. Current log size: ${sizeMB}MB`);

    // Create archive filename with current date
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}`;
    const archivePath = path.join(LOG_DIR, `agent-router.log.${dateStr}.gz`);

    // Check if today's archive already exists
    if (fs.existsSync(archivePath)) {
      logRotation(`Archive for today already exists: ${archivePath}. Skipping rotation.`);
      return;
    }

    // Gzip the current log
    try {
      execSync(`gzip -c ${SOURCE_LOG} > ${archivePath}`, { stdio: 'pipe' });
      logRotation(`Created archive: ${archivePath}`);
    } catch (err) {
      logRotation(`Failed to create gzip archive: ${err.message}`, 'ERROR');
      return;
    }

    // Clear the original log file (keep it for ongoing logging)
    try {
      fs.writeFileSync(SOURCE_LOG, '', 'utf8');
      logRotation(`Cleared current log file: ${SOURCE_LOG}`);
    } catch (err) {
      logRotation(`Failed to clear log file: ${err.message}`, 'ERROR');
      return;
    }

    // Delete logs older than RETENTION_DAYS
    try {
      const files = fs.readdirSync(LOG_DIR);
      const rotatedLogs = files.filter(f => f.match(/^agent-router\.log\.\d{4}-\d{2}-\d{2}\.gz$/));

      const now = new Date();
      let deletedCount = 0;

      rotatedLogs.forEach(filename => {
        const filePath = path.join(LOG_DIR, filename);
        const fileStats = fs.statSync(filePath);
        const ageMs = now.getTime() - fileStats.mtime.getTime();
        const ageDays = Math.floor(ageMs / (1000 * 60 * 60 * 24));

        if (ageDays > RETENTION_DAYS) {
          try {
            fs.unlinkSync(filePath);
            logRotation(`Deleted old log: ${filename} (${ageDays} days old)`);
            deletedCount++;
          } catch (err) {
            logRotation(`Failed to delete ${filename}: ${err.message}`, 'WARN');
          }
        }
      });

      if (deletedCount === 0) {
        logRotation(`No old logs to delete. Newest logs: ${rotatedLogs.slice(0, 3).join(', ')}`);
      } else {
        logRotation(`Deleted ${deletedCount} log file(s) older than ${RETENTION_DAYS} days`);
      }
    } catch (err) {
      logRotation(`Failed to clean up old logs: ${err.message}`, 'WARN');
    }

    logRotation(`Log rotation completed successfully`);
  } catch (error) {
    logRotation(`Unexpected error during log rotation: ${error.message}`, 'ERROR');
  }
}

// Run rotation if called directly
if (require.main === module) {
  rotateAgentRouterLogs();
  process.exit(0);
}

module.exports = { rotateAgentRouterLogs };
