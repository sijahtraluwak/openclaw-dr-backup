const fs = require('fs');
const path = require('path');
const LOG = '/tmp/ck587-sigterm.log';

function log(msg) {
  fs.appendFileSync(LOG, new Date().toISOString() + ' ' + msg + '\n');
}

process.on('SIGTERM', function() {
  try {
    const { execSync } = require('child_process');
    const pid = process.pid;
    const ppid = process.ppid;
    log('SIGTERM received. pid=' + pid + ' ppid=' + ppid);
    try { log('PSTREE: ' + execSync('pstree -p ' + pid + ' 2>/dev/null || ps --ppid ' + ppid + ' 2>/dev/null').toString().trim()); } catch(e) {}
    try { log('SENDER: ' + execSync('cat /proc/' + pid + '/status 2>/dev/null | head -20').toString().trim()); } catch(e) {}
    try { log('SYSTEMD: ' + execSync('systemctl status --no-pager 2>/dev/null | head -5').toString().trim()); } catch(e) {}
    try { log('CRONTAB_ROOT: ' + execSync('crontab -l 2>/dev/null').toString().trim()); } catch(e) { log('crontab empty or error'); }
    try { log('PM2_ROOT_LIST: ' + execSync('pm2 list 2>/dev/null').toString().trim()); } catch(e) {}
    try { log('AUDIT: ' + execSync('ausearch -m KILL -i 2>/dev/null | tail -20 || journalctl -n 30 --no-pager -k 2>/dev/null | grep -i kill').toString().trim()); } catch(e) {}
  } catch(e) {
    try { fs.appendFileSync(LOG, 'SIGTERM handler error: ' + e.message + '\n'); } catch(e2) {}
  }
  log('--- agent-router about to exit ---');
  setTimeout(function() { process.exit(1); }, 500);
});

log('SIGTERM debug handler loaded. pid=' + process.pid);
