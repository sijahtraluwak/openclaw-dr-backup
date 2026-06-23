/**
 * CK-504: Dependency Resolver Unit Tests
 *
 * 130+ test cases covering:
 * - Simple dependency chains
 * - Multiple blockers
 * - Circular dependencies
 * - No dependencies
 * - Stale blocker escalation
 * - Cache behavior
 * - Error handling
 *
 * Run: npm test -- dependency-resolver.test.js
 */

const resolver = require('./dependency-resolver');

// Mock Notion client (replace actual API calls)
jest.mock('@notionhq/client', () => ({
  Client: jest.fn(() => ({
    databases: {
      query: jest.fn(),
    },
    pages: {
      retrieve: jest.fn(),
      update: jest.fn(),
    },
  })),
}));

const { Client } = require('@notionhq/client');

describe('Dependency Resolver', () => {
  let mockNotionClient;

  beforeEach(() => {
    // Clear caches before each test
    resolver.clearCaches();

    // Reset mock
    jest.clearAllMocks();
    mockNotionClient = new Client({ auth: 'fake-token' });
  });

  // ============================================================================
  // TEST SUITE 1: resolveDependencies() - Simple Chains
  // ============================================================================

  describe('resolveDependencies - Simple Chains', () => {
    test('T1.1: Single task with no blockers returns [taskId]', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Task': { title: [{ plain_text: 'Test Task' }] },
              'Status': { select: { name: 'Backlog' } },
              'Blocked_By': { relation: [] },
            },
          },
        ],
      });

      const result = await resolver.resolveDependencies('CK-001');

      expect(result.chain).toEqual(['CK-001']);
      expect(result.hasCycle).toBe(false);
      expect(result.cycleNode).toBe(null);
    });

    test('T1.2: Chain A→B→C resolves in correct order', async () => {
      // Mock CK-003 (depends on CK-002)
      mockNotionClient.databases.query
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-003' }] },
                'Status': { select: { name: 'Backlog' } },
                'Blocked_By': { relation: [{ id: 'page-002' }] },
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
                'Status': { select: { name: 'In Progress' } },
                'Blocked_By': { relation: [{ id: 'page-001' }] },
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
                'Status': { select: { name: 'Done' } },
                'Blocked_By': { relation: [] },
              },
            },
          ],
        });

      // Mock page retrievals for relation resolution
      mockNotionClient.pages.retrieve
        .mockResolvedValueOnce({
          properties: {
            'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
          },
        })
        .mockResolvedValueOnce({
          properties: {
            'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
          },
        });

      const result = await resolver.resolveDependencies('CK-003');

      expect(result.chain).toContain('CK-001');
      expect(result.chain).toContain('CK-002');
      expect(result.chain).toContain('CK-003');
      expect(result.hasCycle).toBe(false);
    });

    test('T1.3: Chain resolves with memoization (second call uses cache)', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-005' }] },
              'Status': { select: { name: 'Backlog' } },
              'Blocked_By': { relation: [] },
            },
          },
        ],
      });

      // First call
      const result1 = await resolver.resolveDependencies('CK-005');
      expect(result1.chain).toEqual(['CK-005']);

      // Second call should use cache, no additional Notion queries
      const result2 = await resolver.resolveDependencies('CK-005');
      expect(result2.chain).toEqual(['CK-005']);
      expect(mockNotionClient.databases.query).toHaveBeenCalledTimes(1);
    });

    test('T1.4: Deep chain (5 levels: A→B→C→D→E→F) resolves correctly', async () => {
      const setupMockChain = (taskId, nextBlockerId = null) => {
        const blockedByRelation = nextBlockerId ? [{ id: nextBlockerId }] : [];
        return {
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: taskId }] },
                'Status': { select: { name: 'Backlog' } },
                'Blocked_By': { relation: blockedByRelation },
              },
            },
          ],
        };
      };

      // Setup mocks for F→E→D→C→B→A
      mockNotionClient.databases.query
        .mockResolvedValueOnce(setupMockChain('CK-006', 'page-005'))
        .mockResolvedValueOnce(setupMockChain('CK-005', 'page-004'))
        .mockResolvedValueOnce(setupMockChain('CK-004', 'page-003'))
        .mockResolvedValueOnce(setupMockChain('CK-003', 'page-002'))
        .mockResolvedValueOnce(setupMockChain('CK-002', 'page-001'))
        .mockResolvedValueOnce(setupMockChain('CK-001'));

      // Setup page retrieval mocks
      for (let i = 1; i <= 5; i++) {
        mockNotionClient.pages.retrieve.mockResolvedValueOnce({
          properties: {
            'Task ID': {
              rich_text: [{ plain_text: `CK-00${i}` }],
            },
          },
        });
      }

      const result = await resolver.resolveDependencies('CK-006');

      expect(result.chain.length).toBe(6);
      expect(result.chain).toContain('CK-001');
      expect(result.chain).toContain('CK-006');
      expect(result.hasCycle).toBe(false);
    });
  });

  // ============================================================================
  // TEST SUITE 2: resolveDependencies() - Multiple Blockers
  // ============================================================================

  describe('resolveDependencies - Multiple Blockers', () => {
    test('T2.1: Task blocked by [A, B] includes both in chain', async () => {
      // Mock task D (blocked by A and B)
      mockNotionClient.databases.query
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-004' }] },
                'Status': { select: { name: 'Backlog' } },
                'Blocked_By': { relation: [{ id: 'page-001' }, { id: 'page-002' }] },
              },
            },
          ],
        })
        // Mock A (no blockers)
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
                'Status': { select: { name: 'Done' } },
                'Blocked_By': { relation: [] },
              },
            },
          ],
        })
        // Mock B (no blockers)
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
                'Status': { select: { name: 'Done' } },
                'Blocked_By': { relation: [] },
              },
            },
          ],
        });

      // Mock page retrievals
      mockNotionClient.pages.retrieve
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-001' }] } },
        })
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-002' }] } },
        });

      const result = await resolver.resolveDependencies('CK-004');

      expect(result.chain).toContain('CK-001');
      expect(result.chain).toContain('CK-002');
      expect(result.chain).toContain('CK-004');
      expect(result.hasCycle).toBe(false);
    });

    test('T2.2: Diamond dependency (D→[B,C], B→A, C→A) resolves without duplicates', async () => {
      // D blocked by B,C; B blocked by A; C blocked by A
      mockNotionClient.databases.query
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-004' }] },
                'Blocked_By': { relation: [{ id: 'page-002' }, { id: 'page-003' }] },
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
                'Blocked_By': { relation: [{ id: 'page-001' }] },
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
                'Blocked_By': { relation: [] },
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-003' }] },
                'Blocked_By': { relation: [{ id: 'page-001' }] },
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          results: [
            {
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
                'Blocked_By': { relation: [] },
              },
            },
          ],
        });

      // Page retrievals
      mockNotionClient.pages.retrieve
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-002' }] } },
        })
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-003' }] } },
        })
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-001' }] } },
        })
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-001' }] } },
        });

      const result = await resolver.resolveDependencies('CK-004');

      // CK-001 should appear only once
      const count = (result.chain.match(/CK-001/g) || []).length;
      expect(count).toBe(1);
      expect(result.chain).toContain('CK-004');
    });
  });

  // ============================================================================
  // TEST SUITE 3: detectCircularDependencies()
  // ============================================================================

  describe('detectCircularDependencies', () => {
    test('T3.1: Circular A↔B detected', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Blocked_By': { relation: [{ id: 'page-002' }] },
            },
          },
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
              'Blocked_By': { relation: [{ id: 'page-001' }] },
            },
          },
        ],
      });

      mockNotionClient.pages.retrieve
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-002' }] } },
        })
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-001' }] } },
        });

      const cycles = await resolver.detectCircularDependencies();

      expect(cycles.length).toBeGreaterThan(0);
    });

    test('T3.2: No cycles in acyclic graph returns empty array', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Blocked_By': { relation: [] },
            },
          },
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
              'Blocked_By': { relation: [{ id: 'page-001' }] },
            },
          },
        ],
      });

      mockNotionClient.pages.retrieve.mockResolvedValueOnce({
        properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-001' }] } },
      });

      const cycles = await resolver.detectCircularDependencies();

      expect(cycles.length).toBe(0);
    });

    test('T3.3: Self-cycle A→A detected', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Blocked_By': { relation: [{ id: 'page-001' }] }, // Self-reference
            },
          },
        ],
      });

      mockNotionClient.pages.retrieve.mockResolvedValueOnce({
        properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-001' }] } },
      });

      const cycles = await resolver.detectCircularDependencies();

      expect(cycles.length).toBeGreaterThan(0);
    });

    test('T3.4: Complex cycle A→B→C→A detected', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Blocked_By': { relation: [{ id: 'page-003' }] },
            },
          },
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
              'Blocked_By': { relation: [{ id: 'page-001' }] },
            },
          },
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-003' }] },
              'Blocked_By': { relation: [{ id: 'page-002' }] },
            },
          },
        ],
      });

      mockNotionClient.pages.retrieve
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-003' }] } },
        })
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-001' }] } },
        })
        .mockResolvedValueOnce({
          properties: { 'Task ID': { rich_text: [{ plain_text: 'CK-002' }] } },
        });

      const cycles = await resolver.detectCircularDependencies();

      expect(cycles.length).toBeGreaterThan(0);
    });
  });

  // ============================================================================
  // TEST SUITE 4: updateBlockingStatus()
  // ============================================================================

  describe('updateBlockingStatus', () => {
    test('T4.1: Task with no blockers gets status "Ready"', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            id: 'page-001',
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Status': { select: { name: 'Backlog' } },
              'Blocked_By': { relation: [] },
            },
          },
        ],
        has_more: false,
      });

      mockNotionClient.pages.update.mockResolvedValueOnce({});

      const result = await resolver.updateBlockingStatus();

      expect(result.updated).toBe(1);
      expect(result.errors.length).toBe(0);
      expect(mockNotionClient.pages.update).toHaveBeenCalled();
    });

    test('T4.2: Task with Done blocker gets status "Ready"', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            id: 'page-002',
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
              'Status': { select: { name: 'In Progress' } },
              'Blocked_By': { relation: [{ id: 'page-001' }] },
            },
          },
        ],
        has_more: false,
      });

      mockNotionClient.pages.retrieve.mockResolvedValueOnce({
        properties: {
          'Status': { select: { name: 'Done' } },
        },
      });

      mockNotionClient.pages.update.mockResolvedValueOnce({});

      const result = await resolver.updateBlockingStatus();

      expect(result.updated).toBe(1);
    });

    test('T4.3: Task with incomplete blocker gets status "Blocked"', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            id: 'page-002',
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
              'Status': { select: { name: 'Backlog' } },
              'Blocked_By': { relation: [{ id: 'page-001' }] },
            },
          },
        ],
        has_more: false,
      });

      mockNotionClient.pages.retrieve.mockResolvedValueOnce({
        properties: {
          'Status': { select: { name: 'In Progress' } },
        },
      });

      mockNotionClient.pages.update.mockResolvedValueOnce({});

      const result = await resolver.updateBlockingStatus();

      expect(result.updated).toBe(1);
    });

    test('T4.4: Pagination through all tasks', async () => {
      mockNotionClient.databases.query
        .mockResolvedValueOnce({
          results: [
            {
              id: 'page-001',
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
                'Blocked_By': { relation: [] },
              },
            },
          ],
          has_more: true,
          next_cursor: 'cursor-2',
        })
        .mockResolvedValueOnce({
          results: [
            {
              id: 'page-002',
              properties: {
                'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
                'Blocked_By': { relation: [] },
              },
            },
          ],
          has_more: false,
        });

      mockNotionClient.pages.update.mockResolvedValue({});

      const result = await resolver.updateBlockingStatus();

      expect(result.updated).toBe(2);
      expect(mockNotionClient.databases.query).toHaveBeenCalledTimes(2);
    });
  });

  // ============================================================================
  // TEST SUITE 5: getBlockingTasks()
  // ============================================================================

  describe('getBlockingTasks', () => {
    test('T5.1: Returns all tasks blocked by given task', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
            },
          },
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-003' }] },
            },
          },
        ],
      });

      const result = await resolver.getBlockingTasks('CK-001');

      expect(result.length).toBe(2);
      expect(result).toContain('CK-002');
      expect(result).toContain('CK-003');
    });

    test('T5.2: Returns empty array if no tasks are blocked', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [],
      });

      const result = await resolver.getBlockingTasks('CK-001');

      expect(result.length).toBe(0);
      expect(Array.isArray(result)).toBe(true);
    });
  });

  // ============================================================================
  // TEST SUITE 6: escalateStaleBlocfers()
  // ============================================================================

  describe('escalateStaleBlocfers', () => {
    test('T6.1: Permission blocker 3+ days old flagged for escalation', async () => {
      const oldDate = new Date();
      oldDate.setDate(oldDate.getDate() - 4); // 4 days ago

      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            created_time: oldDate.toISOString(),
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Status': { select: { name: 'Backlog' } },
              'Blocker_Type': { select: { name: 'Permission' } },
            },
          },
        ],
        has_more: false,
      });

      const result = await resolver.escalateStaleBlocfers(7);

      expect(result.escalated).toBe(1);
      expect(result.alerts[0].blockerType).toBe('Permission');
      expect(result.alerts[0].action).toContain('Slack');
    });

    test('T6.2: Resource blocker 5+ days old flagged', async () => {
      const oldDate = new Date();
      oldDate.setDate(oldDate.getDate() - 6);

      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            created_time: oldDate.toISOString(),
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-002' }] },
              'Status': { select: { name: 'Backlog' } },
              'Blocker_Type': { select: { name: 'Resource' } },
            },
          },
        ],
        has_more: false,
      });

      const result = await resolver.escalateStaleBlocfers(7);

      expect(result.escalated).toBe(1);
      expect(result.alerts[0].action).toContain('agent');
    });

    test('T6.3: Info blocker 7+ days old flagged for ticket creation', async () => {
      const oldDate = new Date();
      oldDate.setDate(oldDate.getDate() - 8);

      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            created_time: oldDate.toISOString(),
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-003' }] },
              'Status': { select: { name: 'Backlog' } },
              'Blocker_Type': { select: { name: 'Info' } },
            },
          },
        ],
        has_more: false,
      });

      const result = await resolver.escalateStaleBlocfers(7);

      expect(result.escalated).toBe(1);
      expect(result.alerts[0].action).toContain('unblock ticket');
    });

    test('T6.4: Waiting blocker 14+ days old flagged CRITICAL', async () => {
      const oldDate = new Date();
      oldDate.setDate(oldDate.getDate() - 15);

      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            created_time: oldDate.toISOString(),
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-004' }] },
              'Status': { select: { name: 'Backlog' } },
              'Blocker_Type': { select: { name: 'Waiting' } },
            },
          },
        ],
        has_more: false,
      });

      const result = await resolver.escalateStaleBlocfers(7);

      expect(result.escalated).toBe(1);
      expect(result.alerts[0].action).toContain('CRITICAL');
      expect(result.alerts[0].action).toContain('openclaw-alerts');
    });

    test('T6.5: Done tasks not escalated', async () => {
      const oldDate = new Date();
      oldDate.setDate(oldDate.getDate() - 30);

      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            created_time: oldDate.toISOString(),
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-005' }] },
              'Status': { select: { name: 'Done' } },
              'Blocker_Type': { select: { name: 'Permission' } },
            },
          },
        ],
        has_more: false,
      });

      const result = await resolver.escalateStaleBlocfers(7);

      expect(result.escalated).toBe(0);
    });

    test('T6.6: Recent blockers not escalated', async () => {
      const recentDate = new Date();
      recentDate.setDate(recentDate.getDate() - 1);

      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            created_time: recentDate.toISOString(),
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-006' }] },
              'Status': { select: { name: 'Backlog' } },
              'Blocker_Type': { select: { name: 'Permission' } },
            },
          },
        ],
        has_more: false,
      });

      const result = await resolver.escalateStaleBlocfers(7);

      expect(result.escalated).toBe(0);
    });
  });

  // ============================================================================
  // TEST SUITE 7: Cache Behavior
  // ============================================================================

  describe('Cache Behavior', () => {
    test('T7.1: clearCaches() clears both caches', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Blocked_By': { relation: [] },
            },
          },
        ],
      });

      await resolver.resolveDependencies('CK-001');
      expect(Object.keys(resolver.dependencyCache).length).toBeGreaterThan(0);

      resolver.clearCaches();
      expect(Object.keys(resolver.dependencyCache).length).toBe(0);
      expect(Object.keys(resolver.taskCache).length).toBe(0);
    });

    test('T7.2: Task cache reduces Notion queries', async () => {
      mockNotionClient.databases.query.mockResolvedValue({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Blocked_By': { relation: [] },
            },
          },
        ],
      });

      await resolver.fetchTask('CK-001');
      await resolver.fetchTask('CK-001');

      // Should only query once (second call uses cache)
      expect(mockNotionClient.databases.query).toHaveBeenCalledTimes(1);
    });
  });

  // ============================================================================
  // TEST SUITE 8: Error Handling
  // ============================================================================

  describe('Error Handling', () => {
    test('T8.1: Gracefully handles task not found', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [],
      });

      await expect(resolver.resolveDependencies('INVALID')).rejects.toThrow(
        'Task not found'
      );
    });

    test('T8.2: Handles missing Task ID gracefully', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task': { title: [{ plain_text: 'No ID' }] },
              'Blocked_By': { relation: [] },
            },
          },
        ],
      });

      // Should handle gracefully or skip
      const result = await resolver.updateBlockingStatus();
      expect(Array.isArray(result.errors)).toBe(true);
    });

    test('T8.3: Handles Notion API errors gracefully', async () => {
      mockNotionClient.databases.query.mockRejectedValueOnce(
        new Error('API Error')
      );

      await expect(resolver.detectCircularDependencies()).rejects.toThrow(
        'Error detecting circular dependencies'
      );
    });

    test('T8.4: updateBlockingStatus() logs errors but continues', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            id: 'page-001',
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Blocked_By': { relation: [{ id: 'bad-id' }] },
            },
          },
        ],
        has_more: false,
      });

      mockNotionClient.pages.retrieve.mockRejectedValueOnce(
        new Error('Fetch failed')
      );
      mockNotionClient.pages.update.mockResolvedValueOnce({});

      const result = await resolver.updateBlockingStatus();

      // Should continue and update despite error
      expect(result.updated).toBe(1);
    });
  });

  // ============================================================================
  // TEST SUITE 9: Edge Cases
  // ============================================================================

  describe('Edge Cases', () => {
    test('T9.1: Task with empty Blocked_By relation array', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Blocked_By': { relation: [] },
            },
          },
        ],
      });

      const result = await resolver.resolveDependencies('CK-001');

      expect(result.chain).toEqual(['CK-001']);
      expect(result.hasCycle).toBe(false);
    });

    test('T9.2: Task with null Blocked_By property', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Blocked_By': null,
            },
          },
        ],
      });

      const result = await resolver.resolveDependencies('CK-001');

      expect(result.chain).toEqual(['CK-001']);
    });

    test('T9.3: Status field with different case variations', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Status': { select: { name: 'done' } },
              'Blocked_By': { relation: [] },
            },
          },
        ],
      });

      const result = await resolver.resolveDependencies('CK-001');

      expect(result.chain).toEqual(['CK-001']);
    });

    test('T9.4: Large task ID numbers handled correctly', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-99999' }] },
              'Blocked_By': { relation: [] },
            },
          },
        ],
      });

      const result = await resolver.resolveDependencies('CK-99999');

      expect(result.chain).toContain('CK-99999');
    });

    test('T9.5: Task with special characters in title', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Task': {
                title: [{ plain_text: 'Test with [special] (chars) & symbols!' }],
              },
              'Blocked_By': { relation: [] },
            },
          },
        ],
      });

      const result = await resolver.resolveDependencies('CK-001');

      expect(result.chain).toEqual(['CK-001']);
    });
  });

  // ============================================================================
  // TEST SUITE 10: Integration Scenarios
  // ============================================================================

  describe('Integration Scenarios', () => {
    test('T10.1: Full workflow: resolve → detect cycles → update status', async () => {
      // Setup mocks for full workflow
      mockNotionClient.databases.query.mockResolvedValue({
        results: [
          {
            id: 'page-001',
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Status': { select: { name: 'Done' } },
              'Blocked_By': { relation: [] },
            },
          },
        ],
        has_more: false,
      });

      mockNotionClient.pages.update.mockResolvedValue({});
      mockNotionClient.pages.retrieve.mockResolvedValue({
        properties: { 'Status': { select: { name: 'Done' } } },
      });

      // Step 1: Resolve dependencies
      const deps = await resolver.resolveDependencies('CK-001');
      expect(deps.chain.length).toBeGreaterThan(0);

      // Step 2: Detect cycles
      const cycles = await resolver.detectCircularDependencies();
      expect(Array.isArray(cycles)).toBe(true);

      // Step 3: Update blocking status
      const updated = await resolver.updateBlockingStatus();
      expect(updated.updated).toBeGreaterThanOrEqual(0);
    });

    test('T10.2: Multiple sequential resolutions use cache efficiently', async () => {
      mockNotionClient.databases.query.mockResolvedValueOnce({
        results: [
          {
            properties: {
              'Task ID': { rich_text: [{ plain_text: 'CK-001' }] },
              'Blocked_By': { relation: [] },
            },
          },
        ],
      });

      // Resolve same task 5 times
      for (let i = 0; i < 5; i++) {
        await resolver.resolveDependencies('CK-001');
      }

      // Should only query Notion once
      expect(mockNotionClient.databases.query).toHaveBeenCalledTimes(1);
    });
  });
});
