import {z} from 'zod'

// Explicit transport boundary. The existing service still validates each
// operation and enforces permissions, revisions and project membership.
const request=z.object({
  id:z.string().uuid(),project:z.string().uuid(),
  action:z.enum([
    'projectHistory','projectScenes','projectAsk','projectDecision','projectDraft','projectPriority',
    'projectNotes','projectNote','withdrawNote','projectOutput','detachExploration',
    'projectShelf','projectCourse','projectPrepare','projectKit','ignorePractice',
    'projectBook','removeProjectBook','projectReader','projectPassage','projectPreview','projectFigure','advanceReading',
    'projectSources','projectPins','pinSource','readPin','pinFigure','removePin'
  ]),
  data:z.record(z.string(),z.unknown())
}).strict()

export async function projectRequest(service,input,io){
  const {id,project,action,data}=request.parse(input)
  if(Object.hasOwn(data,'project'))throw Error('AMBIGUOUS_PROJECT')
  const result=await service.handle(action,{...data,project},io)
  return {id,project,action,result}
}
