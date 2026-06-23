// CK-517 Kill Switch — PM2 semantics note:
// POST /kill -> /internal/halt -> _shuttingDown=true -> server.close() -> drain ~4s -> process.exit(0)
// stop_exit_codes: [0] means PM2 will NOT auto-restart after a kill-switch drain.
// Agent-router stays down until a human runs:
//   PM2_HOME=/home/chrisops/.pm2 pm2 start /opt/agent-router/ecosystem.config.js
// A forced-timeout exit uses code 1 and WILL trigger PM2 restart (treated as crash).
//
// CK-610: audit-log-roller runs nightly at 02:00 UTC via PM2 cron_restart.
module.exports = {
  apps: [
    {
      name: 'agent-router',
      script: '/opt/agent-router/index.js',
      cwd: '/root',
      env_file: '/opt/openclaw.env',
      env: {
        GOOGLE_MAPS_API_KEY: 'AIzaSyBxsp2-d_wh_t7S4i1-5hvIfxhpSiKYUvo',
        GEMINI_API_KEY: 'AIzaSyDsJzRFLbrEFbO0tsetxJHqVbI5Uc4Y_cM',
      },
      min_uptime: '60s',
      max_restarts: 10,
      restart_delay: 5000,
      exp_backoff_restart_delay: 100,
      watch: false,
      stop_exit_codes: [0],    // CK-517: clean exit(0) = intentional kill — do not restart
      kill_timeout: 10000,
      max_memory_restart: '800M'      // give process 10s to self-exit before PM2 sends SIGKILL
    },
    {
      name: 'audit-log-roller',
      script: '/opt/agent-router/audit-log-roller.js',
      cwd: '/opt/agent-router',
      env_file: '/opt/openclaw.env',
      env: {
        GOOGLE_MAPS_API_KEY: 'AIzaSyBxsp2-d_wh_t7S4i1-5hvIfxhpSiKYUvo',
        GEMINI_API_KEY: 'AIzaSyDsJzRFLbrEFbO0tsetxJHqVbI5Uc4Y_cM',
      },
      cron_restart: '0 2 * * *',   // 02:00 UTC nightly
      autorestart: false,           // do NOT restart on exit — only on cron trigger
      watch: false,
      instances: 1,
    },
    {
      name: 'surprise-me-trigger',
      script: '/opt/agent-router/surprise-me-trigger.js',
      cwd: '/opt/agent-router',
      env_file: '/opt/openclaw.env',
      cron_restart: '0 */3 * * *',  // every 3h pilot cadence (CK-1103)
      autorestart: false,            // run-once cron — do NOT restart on exit
      watch: false,
      instances: 1,
    },
    {
      name: 'daily-task-runner',
      script: '/opt/agent-router/daily-task-runner.js',
      cwd: '/opt/agent-router',
      env_file: '/opt/openclaw.env',
      cron_restart: '0 0 * * *',   // 00:00 UTC daily = 08:00 HKT
      autorestart: false,           // run-once cron — do NOT restart on exit
      watch: false,
      instances: 1,
    }
  ]
};
