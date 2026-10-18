import { describe, expect, it } from 'vitest';
import {
  createMaterial,
  listMaterials,
  updateMaterial
} from '../src/main/services/materialService';
import type {
  MaterialInput,
  MaterialListOptions,
  MaterialPatchInput
} from '../src/shared/types';
import { insertTestNode, insertTestProfile, makeTestDb } from './helpers/db';

const now = Date.parse('2026-10-18T12:00:00+08:00');

function seededDb() {
  const db = makeTestDb();
  insertTestProfile(db);
  insertTestProfile(db, 'profile-other');
  insertTestNode(db, 'profile-test', 'math');
  insertTestNode(db, 'profile-test', 'english');
  insertTestNode(db, 'profile-other', '825');
  return db;
}

describe('createMaterial', () => {
  it('resolves the subject by code and trims text fields', () => {
    const db = seededDb();
    const created = createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '  电路理论·基础篇  ',
      kind: 'book',
      edition: '  第三版 ',
      note: '   '
    });

    expect(created).toMatchObject({
      profileId: 'profile-test',
      subjectId: 'subject-math',
      title: '电路理论·基础篇',
      kind: 'book',
      edition: '第三版',
      note: null,
      active: true
    });
    db.close();
  });

  it('rejects an empty or whitespace-only title', () => {
    const db = seededDb();
    expect(() =>
      createMaterial(db, 'profile-test', {
        subjectCode: 'math',
        title: '   ',
        kind: 'book'
      })
    ).toThrow('INVALID_MATERIAL:title_required');
    db.close();
  });

  it('rejects a subject code that does not belong to the profile', () => {
    const db = seededDb();
    expect(() =>
      createMaterial(db, 'profile-test', {
        subjectCode: '825',
        title: '真题',
        kind: 'past_paper'
      })
    ).toThrow('SUBJECT_NOT_FOUND');

    expect(() =>
      createMaterial(db, 'profile-test', {
        subjectCode: '825',
        title: '越权资料',
        kind: 'other'
      })
    ).toThrow('SUBJECT_NOT_FOUND');
    db.close();
  });

  it('rejects an unknown material kind with a bare code', () => {
    const db = seededDb();
    expect(() =>
      createMaterial(db, 'profile-test', {
        subjectCode: 'math',
        title: '电路',
        kind: 'cd'
      } as unknown as MaterialInput)
    ).toThrow('INVALID_MATERIAL:kind_invalid');
    db.close();
  });

  it('rejects malformed payloads with a bare code', () => {
    const db = seededDb();
    expect(() =>
      createMaterial(db, 'profile-test', null as unknown as MaterialInput)
    ).toThrow('INVALID_MATERIAL:title_required');
    expect(() =>
      createMaterial(db, 'profile-test', {
        subjectCode: 'math',
        title: 42,
        kind: 'book'
      } as unknown as MaterialInput)
    ).toThrow('INVALID_MATERIAL:title_required');
    expect(() =>
      createMaterial(db, 'profile-test', {
        subjectCode: 42,
        title: '电路',
        kind: 'book'
      } as unknown as MaterialInput)
    ).toThrow('SUBJECT_NOT_FOUND');
    db.close();
  });
});

describe('listMaterials', () => {
  it('returns a flat, profile-scoped list without grouping', () => {
    const db = seededDb();
    const book = createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '电路',
      kind: 'book'
    });
    const bank = createMaterial(db, 'profile-test', {
      subjectCode: 'english',
      title: '阅读题库',
      kind: 'question_bank'
    });
    createMaterial(db, 'profile-other', {
      subjectCode: '825',
      title: '别人的资料',
      kind: 'notes'
    });

    const list = listMaterials(db, 'profile-test');
    expect(Array.isArray(list)).toBe(true);
    expect(list.map((m) => m.id).sort()).toEqual([book.id, bank.id].sort());
    expect(list.every((m) => m.profileId === 'profile-test')).toBe(true);
    db.close();
  });

  it('hides inactive materials by default but can include them', () => {
    const db = seededDb();
    const created = createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '电路',
      kind: 'book'
    });
    updateMaterial(db, 'profile-test', created.id, { active: false }, now + 1);

    expect(listMaterials(db, 'profile-test')).toEqual([]);
    expect(
      listMaterials(db, 'profile-test', { includeInactive: true }).map((m) => m.id)
    ).toEqual([created.id]);
    db.close();
  });

  it('omits soft-deleted materials from every listing', () => {
    const db = seededDb();
    const kept = createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '保留',
      kind: 'book'
    });
    const deleted = createMaterial(db, 'profile-test', {
      subjectCode: 'english',
      title: '删除',
      kind: 'notes'
    });
    db.prepare('UPDATE material SET deleted_at = ? WHERE id = ?').run(
      now,
      deleted.id
    );

    expect(listMaterials(db, 'profile-test').map((m) => m.id)).toEqual([kept.id]);
    expect(
      listMaterials(db, 'profile-test', { includeInactive: true }).map((m) => m.id)
    ).toEqual([kept.id]);
    db.close();
  });

  it('filters by subject when asked', () => {
    const db = seededDb();
    createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '电路',
      kind: 'book'
    });
    const bank = createMaterial(db, 'profile-test', {
      subjectCode: 'english',
      title: '题库',
      kind: 'question_bank'
    });

    expect(
      listMaterials(db, 'profile-test', { subjectId: 'subject-english' }).map(
        (m) => m.id
      )
    ).toEqual([bank.id]);
    db.close();
  });

  it('treats a non-object options argument as no options', () => {
    const db = seededDb();
    const created = createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '电路',
      kind: 'book'
    });

    expect(
      listMaterials(db, 'profile-test', null as unknown as MaterialListOptions).map(
        (m) => m.id
      )
    ).toEqual([created.id]);
    expect(
      listMaterials(db, 'profile-test', 'oops' as unknown as MaterialListOptions).map(
        (m) => m.id
      )
    ).toEqual([created.id]);
    db.close();
  });
});

describe('updateMaterial', () => {
  it('patches only the allowed fields and trims text', () => {
    const db = seededDb();
    const created = createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '电路',
      kind: 'book',
      edition: '第二版'
    });

    const patch = {
      title: '  电路·进阶  ',
      kind: 'past_paper',
      edition: '   ',
      note: '  重点  ',
      active: false,
      // 运行时多余字段必须被忽略，不能改写归属。
      profileId: 'profile-other',
      subjectId: 'subject-other'
    } as unknown as MaterialPatchInput;

    const updated = updateMaterial(db, 'profile-test', created.id, patch, now + 1_000);
    expect(updated).toMatchObject({
      id: created.id,
      profileId: 'profile-test',
      subjectId: 'subject-math',
      title: '电路·进阶',
      kind: 'past_paper',
      edition: null,
      note: '重点',
      active: false
    });
    db.close();
  });

  it('rejects an empty title', () => {
    const db = seededDb();
    const created = createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '电路',
      kind: 'book'
    });

    expect(() =>
      updateMaterial(db, 'profile-test', created.id, { title: '  ' }, now + 1)
    ).toThrow('INVALID_MATERIAL:title_required');
    expect(updateMaterial(db, 'profile-test', created.id, {}, now + 2).title).toBe(
      '电路'
    );
    db.close();
  });

  it('rejects an unknown kind with a bare code', () => {
    const db = seededDb();
    const created = createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '电路',
      kind: 'book'
    });

    expect(() =>
      updateMaterial(
        db,
        'profile-test',
        created.id,
        { kind: 'cd' } as unknown as MaterialPatchInput,
        now + 1
      )
    ).toThrow('INVALID_MATERIAL:kind_invalid');
    expect(updateMaterial(db, 'profile-test', created.id, {}, now + 2).kind).toBe(
      'book'
    );
    db.close();
  });

  it('rejects malformed payloads with bare codes', () => {
    const db = seededDb();
    const created = createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '电路',
      kind: 'book'
    });

    expect(() =>
      updateMaterial(
        db,
        'profile-test',
        created.id,
        null as unknown as MaterialPatchInput,
        now + 1
      )
    ).toThrow('INVALID_MATERIAL:title_required');
    expect(() =>
      updateMaterial(
        db,
        'profile-test',
        created.id,
        { title: 42 } as unknown as MaterialPatchInput,
        now + 2
      )
    ).toThrow('INVALID_MATERIAL:title_required');
    expect(() =>
      updateMaterial(
        db,
        'profile-test',
        created.id,
        { active: 'false' } as unknown as MaterialPatchInput,
        now + 3
      )
    ).toThrow('INVALID_MATERIAL:active_invalid');

    // 非法 active 不得被当作 truthy 写入。
    expect(updateMaterial(db, 'profile-test', created.id, {}, now + 4).active).toBe(
      true
    );
    db.close();
  });

  it('cannot reach a material owned by another profile', () => {
    const db = seededDb();
    const created = createMaterial(db, 'profile-test', {
      subjectCode: 'math',
      title: '电路',
      kind: 'book'
    });

    expect(() =>
      updateMaterial(db, 'profile-other', created.id, { title: '越权' }, now + 1)
    ).toThrow('MATERIAL_NOT_FOUND');
    expect(() =>
      updateMaterial(db, 'profile-test', 'missing-material', { title: 'x' }, now + 1)
    ).toThrow('MATERIAL_NOT_FOUND');
    expect(updateMaterial(db, 'profile-test', created.id, {}, now + 2).title).toBe(
      '电路'
    );
    db.close();
  });
});
