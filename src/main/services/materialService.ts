import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type {
  Material,
  MaterialInput,
  MaterialKind,
  MaterialListOptions,
  MaterialPatchInput
} from '../../shared/types';
import {
  insertMaterial,
  listMaterials as listMaterialsRepo,
  updateMaterial as updateMaterialRepo,
  type MaterialPatch
} from '../repositories/materialRepo';

const MATERIAL_KINDS: ReadonlySet<MaterialKind> = new Set<MaterialKind>([
  'book',
  'question_bank',
  'past_paper',
  'notes',
  'other'
]);

function isMaterialKind(value: unknown): value is MaterialKind {
  return typeof value === 'string' && MATERIAL_KINDS.has(value as MaterialKind);
}

function trimToNull(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** 资料列表保持扁平；分组交给 UI。 */
export function listMaterials(
  db: Database.Database,
  profileId: string,
  opts: MaterialListOptions = {}
): Material[] {
  // IPC 参数不可信：非对象选项按“无选项”处理，避免原始 TypeError。
  const safeOpts =
    opts !== null && typeof opts === 'object' ? opts : ({} as MaterialListOptions);
  return listMaterialsRepo(db, profileId, safeOpts);
}

export function createMaterial(
  db: Database.Database,
  profileId: string,
  input: MaterialInput
): Material {
  if (input === null || typeof input !== 'object') {
    throw new Error('INVALID_MATERIAL:title_required');
  }
  const candidate = input as unknown as Record<string, unknown>;

  const title = candidate.title;
  if (typeof title !== 'string' || title.trim().length === 0) {
    throw new Error('INVALID_MATERIAL:title_required');
  }

  if (!isMaterialKind(candidate.kind)) {
    throw new Error('INVALID_MATERIAL:kind_invalid');
  }

  const subjectCode = candidate.subjectCode;
  if (typeof subjectCode !== 'string') throw new Error('SUBJECT_NOT_FOUND');

  const subject = db
    .prepare(
      'SELECT id FROM subject WHERE profile_id = ? AND code = ? AND deleted_at IS NULL'
    )
    .get(profileId, subjectCode) as { id: string } | undefined;
  if (!subject) throw new Error('SUBJECT_NOT_FOUND');

  return insertMaterial(db, {
    id: randomUUID(),
    profileId,
    subjectId: subject.id,
    title: title.trim(),
    kind: candidate.kind,
    edition: trimToNull(candidate.edition) ?? null,
    note: trimToNull(candidate.note) ?? null,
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
  if (patch === null || typeof patch !== 'object') {
    throw new Error('INVALID_MATERIAL:title_required');
  }
  const candidate = patch as unknown as Record<string, unknown>;

  // 只复制允许修改的字段，profileId / subjectId 等归属信息不会被转发。
  const sanitized: MaterialPatch = {};

  if (candidate.title !== undefined) {
    if (
      typeof candidate.title !== 'string' ||
      candidate.title.trim().length === 0
    ) {
      throw new Error('INVALID_MATERIAL:title_required');
    }
    sanitized.title = candidate.title.trim();
  }
  if (candidate.kind !== undefined) {
    if (!isMaterialKind(candidate.kind)) {
      throw new Error('INVALID_MATERIAL:kind_invalid');
    }
    sanitized.kind = candidate.kind;
  }
  if (candidate.active !== undefined) {
    if (typeof candidate.active !== 'boolean') {
      throw new Error('INVALID_MATERIAL:active_invalid');
    }
    sanitized.active = candidate.active;
  }
  if (candidate.edition !== undefined) {
    sanitized.edition = trimToNull(candidate.edition) ?? null;
  }
  if (candidate.note !== undefined) {
    sanitized.note = trimToNull(candidate.note) ?? null;
  }

  return updateMaterialRepo(db, profileId, id, sanitized, now);
}
