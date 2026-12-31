export function bookTarget(store,{topic,version},epoch){
  return !store.access.paused()&&store.access.epoch()===epoch&&(version?
    store.forAssistant('local').resume({topic}).version===version:
    !store.conversation().resume({}).version&&!store.objects.locate('learning',topic))
}
