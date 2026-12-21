import { DatabaseSync } from 'node:sqlite'
import { migrationSQL,schemaVersion } from '../db/database.mjs'

let expected
function entries(db) {
  return new Map(db.prepare(`SELECT name,type,tbl_name,sql FROM sqlite_schema
    WHERE name NOT GLOB 'sqlite_*' AND name NOT GLOB 'terms_*'`).all().map(row=>[row.name,row]))
}

// Empty in-memory reference assembled from the release's own migrations. A valid
// SQLite file can still be missing a trigger that maintains a derived projection.
function baseline() {
  if(!expected) {
    const db=new DatabaseSync(':memory:')
    try {
      for(let n=1;n<=schemaVersion;n++) db.exec(migrationSQL(n))
      expected=entries(db)
    } finally {db.close()}
  }
  return expected
}

const normalized=sql=>sql?.replaceAll('\r\n','\n').trim()
export function checkSchema(db,{restoreMissing=false}={}) {
  const actual=entries(db)
  const missing=[]
  for(const [name,definition] of baseline()) {
    const found=actual.get(name)
    if(!found) {
      if(!restoreMissing || !['trigger','index'].includes(definition.type)) throw Error('MISSING_SCHEMA_OBJECT')
      missing.push(definition.sql)
      continue
    }
    if(found.type!==definition.type || found.tbl_name!==definition.tbl_name ||
        (['trigger','view','index'].includes(found.type) && normalized(found.sql)!==normalized(definition.sql)))
      throw Error('SCHEMA_MISMATCH')
  }
  // Only bundled definitions may be executed. Never execute SQL read from a source file.
  for(const sql of missing) db.exec(sql)
}

export function repairSchemaCandidate(path) {
  const db=new DatabaseSync(path)
  try {
    db.exec('PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE')
    checkSchema(db,{restoreMissing:true})
    db.exec('COMMIT')
  } finally {db.close()}
}
