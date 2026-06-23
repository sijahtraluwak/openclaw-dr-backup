/**
 * PM2 Ecosystem Configuration for Cron Jobs
 * Manages background tasks like log rotation
 */

module.exports = {
  apps: [
    {
      name: 'agent-router-log-rotation',
      script: './logRotation.js',
      cron_restart: '0 2 * * *',  // 2 AM UTC daily
      autorestart: false,         // Don't auto-restart if it completes
      max_memory_restart: '100M',
      error_file: '/var/log/agent-router-rotation-error.log',
      out_file: '/var/log/agent-router-rotation-output.log',
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      env: {
        NODE_ENV: 'production'
      }
    }
  ]
};
