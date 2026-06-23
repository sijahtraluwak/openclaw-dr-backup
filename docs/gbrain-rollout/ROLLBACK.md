# GBrain Rollback Procedures

## Disable GBrain for a Single Agent

1. Edit `/opt/openclaw/agent-capabilities.json`
2. Set `"gbrain": false` for the target agent (or remove the key)
3. Restart agent-router: `sudo -u chrisops pm2 restart agent-router`

The agent will immediately lose access to all three GBrain tools.
Brain context injection and session write-back will also stop.
No data is lost — the brain database is unaffected.

## Disable GBrain for the Entire Fleet

1. In `/opt/openclaw/agent-capabilities.json`, set `"gbrain": false` for all agents.
   Quick one-liner:
   ```bash
   cd /opt/openclaw
   python3 -c "
   import json
   d = json.load(open('agent-capabilities.json'))
   for k in d:
       if k != '_meta' and isinstance(d[k], dict):
           d[k]['gbrain'] = False
   json.dump(d, open('agent-capabilities.json', 'w'), indent=2)
   print('Done — gbrain disabled for all agents')
   "
   ```
2. Restart agent-router: `sudo -u chrisops pm2 restart agent-router`

## Emergency: Remove GBrain Tools Entirely

If the GBrain CLI is crashing or causing agent-router instability:

1. Restore the pre-T5 backup of tools.js:
   ```bash
   cp /opt/agent-router/tools.js.bak.pre-gbrain-t5 /opt/agent-router/tools.js
   ```
2. Restore the pre-T5 index.js:
   ```bash
   cp /opt/agent-router/index.js.bak.pre-gbrain-t5 /opt/agent-router/index.js
   ```
3. Restore capability-validator.js:
   ```bash
   cp /opt/agent-router/capability-validator.js.bak.pre-gbrain-t5 /opt/agent-router/capability-validator.js
   ```
4. Restart: `sudo -u chrisops pm2 restart agent-router`

This fully reverts to the pre-T5 state. The brain database is untouched.

## Backups Created During T5

| File | Backup |
|------|--------|
| `tools.js` | `tools.js.bak.pre-gbrain-t5` |
| `index.js` | `index.js.bak.pre-gbrain-t5` |
| `capability-validator.js` | `capability-validator.js.bak.pre-gbrain-t5` |
| `gbrain-client.js` | `gbrain-client.js.bak.pre-t5` |

## Verifying Rollback

After any rollback, confirm:
```bash
# Agent-router is online
sudo -u chrisops pm2 status agent-router

# No GBrain errors in logs
sudo -u chrisops pm2 logs agent-router --lines 20 --nostream | grep -i gbrain

# Tools are (or are not) registered
curl -s localhost:18800/health 2>/dev/null || echo "Check PM2 logs for startup"
```
