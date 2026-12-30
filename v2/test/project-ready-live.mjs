import {fixture} from './project-ready-fixture.mjs'
import {prepareProject} from '../src/desk/project-idle.mjs'
if(process.argv[2]!=='--use-subscription')throw Error('Explicit --use-subscription required')
const f=await fixture()
try{
  await f.enable(true,{year:'2026',degree:'本科'})
  const phase=await prepareProject(f.cache)
  console.log('research',phase)
  if(phase==='researched'){
    const {preparation:{exam}}=await f.shelf()
    console.log('sources',exam.sources.map(r=>[r.host,r.document,r.usable]),'gaps',exam.missing)
    const exercise=await prepareProject(f.cache)
    console.log('exercise',exercise)
    if(exercise==='ready'){
      const question=await f.ask('做备好的题')
      console.log('cached',question.prepared,question.text?.slice(0,180))
    }
  }
}finally{await f.close()}
