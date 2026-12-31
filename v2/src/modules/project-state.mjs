import {deadlineOrder} from './daily.mjs'

// Project visibility is separate from ownership of a shared daily entry.
export const activeProject=(p='p')=>`${p}.kind='project' AND ${p}.state='active'
  AND (${p}.parent IS NULL OR (w.kind='workspace' AND w.state='active'))`

export function sharedTask(sql,row){
  return !!sql('SELECT 1 FROM project_items WHERE object_id=? AND enabled=1 AND project<>? LIMIT 1')
    .get(row.object_id,row.project)
}

// Read current revisions before limiting visible results. daily.lookup
// checks the channel, the additional guard checks use as a reference.
export function* projectTasks(sql,policy,daily,id,mode='open'){
  const done=mode==='done'
  const filter=mode==='dated'?'AND d.due IS NOT NULL':mode==='feedback'?
    'AND EXISTS(SELECT 1 FROM project_feedback f WHERE f.link=i.id AND f.revision=i.revision AND f.version=d.version)':''
  const order=done?'i.id DESC':`d.due IS NULL,${deadlineOrder},i.id DESC`
  const rows=sql(`SELECT o.uid,o.id FROM project_items i
    CROSS JOIN daily_entries d ON d.object_id=i.object_id AND d.current=1
    CROSS JOIN available o ON o.id=i.object_id AND o.version=d.version
    WHERE i.project=? AND i.enabled=1 AND d.category='task' AND d.done=? AND o.kind='daily' ${filter}
    ORDER BY ${order}`).iterate(id,Number(done))
  for(const r of rows){
    if(!policy.guard.permitted(r.id,undefined,'reference'))continue
    const task=daily.lookup(r.uid)
    if(task)yield task
  }
}
