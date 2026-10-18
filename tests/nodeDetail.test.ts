import { describe, expect, it } from 'vitest';
import { applyEvidence } from '../src/main/repositories/treeRepo';
import { createManualTask } from '../src/main/services/calendarService';
import { getNodeDetail } from '../src/main/services/nodeDetailService';
import { seedTargetTree } from '../src/main/seed/targetTree';
import {
  insertTestNode,
  insertTestProfile,
  makeTestDb
} from './helpers/db';

const now = Date.parse('2026-10-18T12:00:00+08:00');

function seededDb() {
  const db = makeTestDb();
  insertTestProfile(db);
  seedTargetTree(db, 'profile-test');
  return db;
}

describe('getNodeDetail', () => {
  it('throws NODE_NOT_FOUND for a missing node', () => {
    const db = seededDb();
    expect(() => getNodeDetail(db, 'profile-test', 'missing-node')).toThrow(
      'NODE_NOT_FOUND'
    );
    db.close();
  });

  it('throws NODE_NOT_FOUND for a node owned by another profile', () => {
    const db = seededDb();
    insertTestProfile(db, 'profile-other');
    const foreignNode = insertTestNode(db, 'profile-other', 'foreign');

    expect(() => getNodeDetail(db, 'profile-test', foreignNode)).toThrow(
      'NODE_NOT_FOUND'
    );
    db.close();
  });

  it('returns a null state and breadcrumb for a node without a state row', () => {
    const db = seededDb();
    const nodeId = insertTestNode(db, 'profile-test', 'plain');

    const detail = getNodeDetail(db, 'profile-test', nodeId);
    expect(detail.node.id).toBe(nodeId);
    expect(detail.subjectName).toBe('科目 plain');
    expect(detail.moduleName).toBe('模块 plain');
    expect(detail.state).toBeNull();
    expect(detail.evidenceCount).toBe(0);
    expect(detail.tasks).toEqual([]);
    expect(detail.taskCount).toBe(0);
    db.close();
  });

  it('counts evidence and exposes the updated mastery state', () => {
    const db = seededDb();
    const nodeId = insertTestNode(db, 'profile-test', 'evidence');

    applyEvidence(db, 'profile-test', nodeId, null, 'practice', 4, now);
    applyEvidence(db, 'profile-test', nodeId, null, 'practice', 5, now + 1_000);

    const detail = getNodeDetail(db, 'profile-test', nodeId);
    expect(detail.evidenceCount).toBe(2);
    expect(detail.state).not.toBeNull();
    expect(detail.state?.reviewCount).toBe(2);
    expect(detail.state?.mastery).toBeGreaterThan(0);
    db.close();
  });

  it('returns linked tasks newest first and excludes soft-deleted tasks', () => {
    const db = seededDb();
    const nodeId = insertTestNode(db, 'profile-test', 'tasks');

    createManualTask(
      db,
      'profile-test',
      { title: '较早任务', date: '2026-10-20', plannedMin: 30, nodeId },
      now
    );
    const middle = createManualTask(
      db,
      'profile-test',
      { title: '中间任务', date: '2026-10-21', plannedMin: 40, nodeId },
      now + 1_000
    );
    createManualTask(
      db,
      'profile-test',
      { title: '较新任务', date: '2026-10-22', plannedMin: 50, nodeId },
      now + 2_000
    );
    db.prepare('UPDATE task SET deleted_at = ? WHERE id = ?').run(
      now + 3_000,
      middle.id
    );

    const detail = getNodeDetail(db, 'profile-test', nodeId);
    expect(detail.tasks.map((task) => task.title)).toEqual([
      '较新任务',
      '较早任务'
    ]);
    expect(detail.tasks.every((task) => task.scheduledDate >= '2026-10-20')).toBe(
      true
    );
    expect(detail.taskCount).toBe(2);
    db.close();
  });

  it('caps the task list at 20 while taskCount counts all linked tasks', () => {
    const db = seededDb();
    const nodeId = insertTestNode(db, 'profile-test', 'many');

    for (let index = 0; index < 21; index += 1) {
      createManualTask(
        db,
        'profile-test',
        {
          title: `任务 ${index}`,
          date: '2026-10-22',
          plannedMin: 20,
          nodeId
        },
        now + index
      );
    }

    const detail = getNodeDetail(db, 'profile-test', nodeId);
    expect(detail.tasks).toHaveLength(20);
    expect(detail.taskCount).toBe(21);
    db.close();
  });
});
