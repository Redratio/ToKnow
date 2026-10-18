import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type {
  Material,
  MaterialInput,
  MaterialListOptions,
  MaterialPatchInput
} from '../../shared/types';
import {
  insertMaterial,
  listMaterials as listMaterialsRepo,
  updateMaterial as updateMaterialRepo,
  type MaterialPatch
} from '../repositories/materialRepo';

function trimToNull(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** 资料列表保持扁平；分组交给 UI。 */
export function listMaterials(
  db: Database.Database,
  profileId: string,
  opts: MaterialListOptions = {}
): Material[] {
  return listMaterialsRepo(db, profileId, opts);
}

export function createMaterial(
  db: Database.Database,
  profileId: string,
  input: MaterialInput,
  now = Date.now()
): Material {
  const title = input.title.trim();
  if (!title) throw new Error('INVALID_MATERIAL:title_required');

  const subject = db
    .prepare(
      'SELECT id FROM subject WHERE profile_id = ? AND code = ? AND deleted_at IS NULL'
    )
    .get(profileId, input.subjectCode) as { id: string } | undefined;
  if (!subject) throw new Error('SUBJECT_NOT_FOUND');

  return insertMaterial(db, {
    id: randomUUID(),
    profileId,
    subjectId: subject.id,
    title,
    kind: input.kind,
    edition: trimToNull(input.edition) ?? null,
    note: trimToNull(input.note) ?? null,
    active: true
  });
}

export function updateMaterial(
  db: Database.Database,
  profileId: string,
  id: string,
  patch: MaterialPatchInput,
  now = Date.now()
): Material {
  // 只复制允许修改的字段，profileId / subjectId 等归属信息不会被转发。
  const sanitized: MaterialPatch = {};

  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (!title) throw new Error('INVALID_MATERIAL:title_required');
    sanitized.title = title;
  }
  if (patch.kind !== undefined) sanitized.kind = patch.kind;
  if (patch.edition !== undefined) {
    sanitized.edition = trimToNull(patch.edition) ?? null;
  }
  if (patch.note !== undefined) {
    sanitized.note = trimToNull(patch.note) ?? null;
  }
  if (patch.active !== undefined) sanitized.active = patch.active;

  return updateMaterialRepo(db, profileId, id, sanitized, now);
}
