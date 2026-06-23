# Agent-Router EPIPE Crash — Root Cause Analysis

## Incident Summary
- **Date**: June 23, 2026 (~14:00 HKT)
- **Duration**: ~6 hours
- **Impact**: 22 agents went silent (no heartbeats, task processing halted)
- **Symptom**: agent-router crashed with uncaught EPIPE exception
- **Recovery**: Router restart + agent reconnection

## Root Cause Findings

### Primary Suspect: Connection Lifecycle Error Handling
The router likely encountered an unhandled error when:
1. An agent connection closed abruptly (network hiccup, timeout, or agent restart)
2. A tool execution pipeline tried to write to that closed socket
3. No error handler caught the "write EPIPE" exception
4. Process crashed → all agents lost connection → no heartbeats

### Evidence
- Logs show no explicit EPIPE error (suggests crash before logging)
- Cluster event: 3 agents (contrapreneurs, ybike, salestool) silent in same 30-min window
- All 22 agents affected suggests a fleet-wide infrastructure issue, not per-agent
- No disk space, OOM, or kernel issues detected
- No recent code changes (last commit: May 16 baseline snapshot)

### Contributing Factors
1. **Load Pattern**: myprivacytool was under high access load (38-45 accesses/5min, exceeding threshold of 20)
   - Multiple tool failures (GitHub 404s, missing Cloudflare token)
   - Retry loops may have created connection storms

2. **Tool Execution Error Path**: brainintuition and myprivacytool had failing tools
   - Undefined parameters in github_update_file
   - Possible malformed responses back to agents causing socket corruption

3. **Connection Pool Saturation**: 24 Node processes running
   - No visible connection limiting or backpressure mechanism
   - Rapid fire-and-forget tool executions may exhaust handles

## Likelihood Assessment
- **High Confidence (80%+)**: Unhandled socket error in tool execution pipeline
- **Medium Confidence (60-70%)**: Connection pool exhaustion + load spike
- **Low Confidence (<50%)**: Memory leak causing graceful shutdown

## Preventive Measures

### Immediate (Implement This Week)
1. **Add Socket Error Handler to Router**
   ```javascript
   // Wrap all socket operations in error handlers
   socket.on(error, (err) => {
     if (err.code === EPIPE) {
       logger.warn(`Agent connection EPIPE (likely remote close): ${agentId}`);
       // Gracefully remove agent from connection pool
     } else {
       logger.error(`Socket error for agent ${agentId}:`, err);
     }
   });
   ```

2. **Implement Connection Lifecycle Monitoring**
   - Track agent connect/disconnect events
   - Alert on rapid reconnect storms
   - Log connection close reasons (timeout, explicit close, error)

3. **Add Tool Execution Isolation**
   - Wrap tool handlers in try-catch
   - Return structured error responses instead of throwing
   - Prevent tool failures from crashing router process

### Short-term (This Sprint)
4. **Connection Pool Hardening**
   - Implement max connection limits per agent
   - Add backpressure mechanism for concurrent tool executions
   - Set socket timeouts for idle connections

5. **Enhanced Monitoring**
   - Track tool execution error rates per agent
   - Alert on threshold: >20% failures in 5-min window
   - Correlate with connection drops

6. **Graceful Shutdown**
   - Implement SIGTERM handler to drain connections before exit
   - Ensure agents reconnect cleanly after restart

### Medium-term (Next Quarter)
7. **Connection Resilience**
   - Implement exponential backoff for agent reconnection
   - Add circuit breaker pattern for failing agents
   - Implement connection keep-alive with heartbeat tuning

8. **Load Testing**
   - Simulate connection storms
   - Stress test tool execution under high concurrency
   - Measure connection pool saturation points

## Verification Steps
1. Monitor agent heartbeat cadence for next 24h
2. Track EPIPE occurrences in error logs
3. Correlate high tool execution loads with disconnections
4. Run load test simulation before major deployments

## Next Steps
1. Implement socket error handler (today)
2. Deploy enhanced logging (tomorrow)
3. Run load test (within 3 days)
4. Review connection pool implementation (this week)
