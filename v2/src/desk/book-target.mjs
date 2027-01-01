export function bookTarget(store,{topic,version,project,share,projectConsent,name},epoch){
  if(projectConsent&&(!project||!share||projectConsent==='pages'&&!/\.pdf$/i.test(name)))return false
  if(project)return !version&&!!share===!!projectConsent&&store.access.epoch()===epoch&&
    store.projectMemory.tabs([project]).items[0]?.name===topic
  return !store.access.paused()&&store.access.epoch()===epoch&&(version?
    store.forAssistant('local').resume({topic}).version===version:
    !store.conversation().resume({}).version&&!store.objects.locate('learning',topic))
}
