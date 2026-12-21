// Subscription probes only. Do not inherit the user's interactive model.
export const probeModel='gpt-6-luna'
export function selectProbeModel(models,modality='text') {
  const choice=models.data.find(m=>m.model===probeModel && !m.hidden &&
    m.inputModalities?.includes(modality) &&
    m.supportedReasoningEfforts?.some(x=>x.reasoningEffort==='low'))
  if(!choice) throw Error('Lightweight test model unavailable. No inference requested.')
  return choice
}

// Check the assigned model before the test sends any user content.
export function testTransport(connect) {
  return async (...args)=>{
    const client=await connect(...args)
    return {...client,async request(method,params) {
      if(method!=='thread/start') return client.request(method,params)
      const {model}=selectProbeModel(await client.request('model/list',{}))
      const result=await client.request(method,{...params,model})
      if(result.model!==model || result.reasoningEffort!=='low') throw Error('Unexpected test model. No inference requested.')
      return result
    }}
  }
}
