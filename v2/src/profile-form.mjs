import {describeUpdate} from './confirmation.mjs'
import {preferenceResolver} from './semantic.mjs'

export function profileForm(server,getProfile,infer) {
  const resolvePreference=preferenceResolver(infer)
  return async (args,{signal}={})=>{
    const capability=server.server.getClientCapabilities()?.elicitation
    if(!capability?.form || signal?.aborted) return {status:'review_required'}
    let missing=false
    const outcome=await resolvePreference(getProfile(),args,async preview=>{
      if(signal?.aborted) {missing=true;return false}
      try {
        const result=await server.server.elicitInput({mode:'form',message:describeUpdate(preview),
          requestedSchema:{type:'object',properties:{approve:{type:'boolean',title:'确认此次档案修改',default:false}},
            required:['approve']}},{timeout:180000,signal})
        missing=signal?.aborted || result.action==='cancel'
        return !missing && result.action==='accept' && result.content?.approve===true
      } catch {missing=true;return false}
    })
    return missing?{status:'not_confirmed'}:outcome??{status:'skipped'}
  }
}
