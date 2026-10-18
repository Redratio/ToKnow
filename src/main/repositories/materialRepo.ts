import type Database from 'better-sqlite3';
import type { Material, MaterialKind } from '../../shared/types';
import { mapMaterial, type MaterialRow } from '../db/rows';

export interface MaterialListOptions {
  subjectId?: string;
  includeInactive?: boolean;
}

export interface MaterialPatch {
  title?: string;
  kind?: MaterialKind;
  edition?: string | null;
  note?: string | null;
  active?: boolean;
}

function getMaterialOrThrow(
  db: Database.Database,
  profileId: string,
  id: string
): Material {
  const row = db
    .prepare(
      `SELECT * FROM material
       WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`
    )
    .get(id, profileId) as MaterialRow | undefined;
  if (!row) throw new Error('MATERIAL_NOT_FOUND');
  return mapMaterial(row);
}

export function listMaterials(
  db: Database.Database,
  profileId: string,
  opts: MaterialListOptions = {}
): Material[] {
  const clauses = ['profile_id = ?', 'deleted_at IS NULL'];
  const params: (string | number)[] = [profileId];

  if (!opts.includeInactive) clauses.push('active = 1');
  if (opts.subjectId !== undefined) {
    clauses.push('subject_id = ?');
    params.push(opts.subjectId);
  }

  const rows = db
    .prepare(
      `SELECT * FROM material
       WHERE ${clauses.join(' AND ')}
       ORDER BY subject_id, created_at, id`
    )
    .all(...params) as MaterialRow[];
  return rows.map(mapMaterial);
}

export function insertMaterial(
  db: Database.Database,
  material: Material
): Material {
  // 资料必须挂在当前 profile 自己的科目上，防止跨 profile 关联。
  const subject = db
    .prepare(
      `SELECT 1 FROM subject
       WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`
    )
    .get(material.subjectId, material.profileId);
  if (!subject) throw new Error('SUBJECT_NOT_FOUND');

  const now = Date.now();
  db.prepare(
    `INSERT INTO material
      (id, profile_id, subject_id, title, kind, edition, note, active,
       created_at, updated_at, deleted_at, device_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
  ).run(
    material.id,
    material.profileId,
    material.subjectId,
    material.title,
    material.kind,
    material.edition,
    material.note,
    material.active ? 1 : 0,
    now,
    now,
    'local'
  );
  return getMaterialOrThrow(db, material.profileId, material.id);
}

export function updateMaterial(
  db: Database.Database,
  profileId: string,
  id: string,
  patch: MaterialPatch,
  now: number
): Material {
  // 先确认该资料属于当前 profile 且未被软删除，再执行更新。
  getMaterialOrThrow(db, profileId, id);

  const sets: string[] = [];
  const params: (string | number | null)[] = [];

  if (patch.title !== undefined) {
    sets.push('title = ?');
    params.push(patch.title);
  }
  if (patch.kind !== undefined) {
    sets.push('kind = ?');
    params.push(patch.kind);
  }
  if (patch.edition !== undefined) {
    sets.push('edition = ?');
    params.push(patch.edition);
  }
  if (patch.note !== undefined) {
    sets.push('note = ?');
    params.push(patch.note);
  }
  if (patch.active !== undefined) {
    sets.push('active = ?');
    params.push(patch.active ? 1 : 0);
  }

  if (sets.length > 0) {
    db.prepare(
      `UPDATE material SET ${sets.join(', ')}, updated_at = ?
       WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`
    ).run(...params, now, id, profileId);
  }

  return getMaterialOrThrow(db, profileId, id);
}
