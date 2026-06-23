# Fleet Alert Engine — Exception-Based Alerting

Production alerting for the Fleet Intelligence Layer v1.0. Sends Slack alerts **only when something is wrong** — no daily digests, no noise.

## Overview

The Fleet Alert Engine monitors:
1. **Tool Health** — error rates, downtime
2. **Chain Execution** — failure rates, stalls (critical chains)
3. **Agent Adoption** — tool usage per agent per day
4. **Compliance Tools** — immediate CRITICAL alerts on any error

## Alert Rules

### Tool Health
- **WARNING**: Error rate ≥ 1% (over 15-minute window)
- **CRITICAL**: Error rate ≥ 5% (over 15-minute window)
- **CRITICAL**: Tool explicitly marked DOWN

### Chain Health
- **WARNING**: Failure rate ≥ 2% (over 30-minute window)
- **CRITICAL**: 
  - Any critical chain (CHAIN-021, CHAIN-040, CHAIN-041) failing
  - Any critical chain stalled (zero runs in 24h)

### Agent Adoption
- **WARNING**: Agent uses < 3 distinct tools in last 24h
- **NOTE**: Agents on `ignored_agents` list are excluded

### Compliance Tools
- **CRITICAL**: Any error in `compliance_*` tools
- **IMMEDIATE**: No statistical threshold; alerts on first occurrence
- **Window**: Tracked over 1 hour to avoid re-alerting

## Configuration

Edit `/opt/agent-router/alerts/alerts_config.yaml`:

```yaml
# Thresholds
tool_error_threshold_percent: 1
tool_error_critical_percent: 5
chain_failure_threshold_percent: 2
agent_min_tools_per_day: 3

# Critical chains (for stall detection)
critical_chains:
  - CHAIN-021
  - CHAIN-040
  - CHAIN-041

# Agents to ignore (intentionally dormant)
ignored_agents: []

# Slack
slack_channel: '#all-krispyking-projects'

# Scheduler
evaluation_interval_sec: 60              # Run rules every 60 seconds
alert_hysteresis_minutes: 30             # Resolve alerts after 30 min healthy
```

## Installation

### 1. Copy files to droplet
```bash
scp fleet_alert_engine.py root@165.232.173.166:/opt/agent-router/alerts/
scp alerts_config.yaml root@165.232.173.166:/opt/agent-router/alerts/
scp fleet_alert_engine.sh root@165.232.173.166:/opt/agent-router/alerts/
ssh root@165.232.173.166 chmod +x /opt/agent-router/alerts/fleet_alert_engine.sh
```

### 2. Set Slack bot token
```bash
ssh root@165.232.173.166 'echo "export SLACK_BOT_TOKEN=xoxb-..." >> /root/.env'
```

### 3. Install under PM2
```bash
ssh root@165.232.173.166 'pm2 start /opt/agent-router/alerts/fleet_alert_engine.sh \
  --name fleet-alert-engine \
  --cwd /opt/agent-router/alerts \
  --env "ALERTS_DRY_RUN=false"'
ssh root@165.232.173.166 'pm2 save'
```

### 4. Verify
```bash
ssh root@165.232.173.166 'pm2 logs fleet-alert-engine --lines 20'
```

## Usage

### Start/Stop
```bash
# Start
pm2 start fleet-alert-engine

# Stop
pm2 stop fleet-alert-engine

# Restart
pm2 restart fleet-alert-engine

# View logs
pm2 logs fleet-alert-engine
```

### Dry-Run Mode (Testing)
```bash
# Start in dry-run (logs alerts instead of sending to Slack)
pm2 start /opt/agent-router/alerts/fleet_alert_engine.sh \
  --name fleet-alert-engine-dryrun \
  --env "ALERTS_DRY_RUN=true"

# View output
pm2 logs fleet-alert-engine-dryrun --lines 50
```

### Change Thresholds
1. Edit `/opt/agent-router/alerts/alerts_config.yaml`
2. Restart the service:
   ```bash
   pm2 restart fleet-alert-engine
   ```

### Add Ignored Agents
1. Edit `alerts_config.yaml`:
   ```yaml
   ignored_agents:
     - dormant-agent-1
     - dormant-agent-2
   ```
2. Restart.

## Alert Message Format

**CRITICAL Tool Failure:**
```
🔴 Fleet Alert — Tuesday 23rd June 2026 (14:30 HKT)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Issue: Tool failures above threshold
• Tool: github_actions_trigger
• Error rate: 4.2% in last 15 min
• Recent errors: 5

@here
```

**Compliance Alert:**
```
🔴 COMPLIANCE ALERT — Tuesday 23rd June 2026 (14:30 HKT)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Issue: compliance_export_data runtime error
• Tool: compliance_export_data
• Errors in last hour: 3
Required: Investigate immediately

@here
```

**Resolution:**
```
✅ Fleet Alert Resolved — Tuesday 23rd June 2026 (15:00 HKT)
• Alert: tool_health_github_actions_trigger
• Duration: healthy for 30 minutes
```

## Alert Deduplication

The engine tracks open alerts and:
- **Does NOT** re-send the same alert every minute
- **Does ESCALATE** if severity increases (WARNING → CRITICAL)
- **Does RESOLVE** after the metric has been healthy for 30 minutes (configurable)

## Monitoring the Monitoring

The engine itself has minimal dependencies:
- Reads from: `/opt/agent-router/logs/tool-result-raw.log`
- Writes to: Slack channel (via API)
- No external services required

If the engine stops:
```bash
pm2 logs fleet-alert-engine --err
# Or check droplet directly
ssh root@165.232.173.166 'tail -50 /opt/agent-router/alerts/alerts.log'
```

## Troubleshooting

### Slack token not found
```bash
# Check if token is set
ssh root@165.232.173.166 'echo $SLACK_BOT_TOKEN'

# If empty, set it
ssh root@165.232.173.166 'echo "export SLACK_BOT_TOKEN=xoxb-..." >> /root/.env'
ssh root@165.232.173.166 'source /root/.env && pm2 restart fleet-alert-engine'
```

### No alerts appearing
1. Check dry-run mode is OFF: `pm2 show fleet-alert-engine | grep ALERTS_DRY_RUN`
2. Check logs: `pm2 logs fleet-alert-engine`
3. Test with dry-run first: `ALERTS_DRY_RUN=true python3 fleet_alert_engine.py`

### Too many alerts
- Increase thresholds in `alerts_config.yaml`
- Add agents to `ignored_agents` list
- Increase `alert_hysteresis_minutes` to reduce resolution noise

## Future Enhancements

- [ ] Metrics stored in Supabase instead of log files
- [ ] Dashboard showing alert history
- [ ] Per-team/per-chain alert routing
- [ ] Custom hooks for auto-remediation
- [ ] Integration with incident tracking (Jira, Linear)
