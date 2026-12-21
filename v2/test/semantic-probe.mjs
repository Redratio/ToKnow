import assert from 'node:assert/strict'
import {inferPreference} from '../src/semantic.mjs'
import {validateDecision} from '../src/modules/profile-semantic.mjs'
if(process.argv[2]!=='--use-subscription') throw Error('Requires --use-subscription')
const packet={text:'刚提到的两件事里，怎么学那一点仅限国家电网二批电工类考试，时间安排照旧。',
  targets:[{scope:'日程',facet:'可用时间',layer:'今天'},{scope:'学习',facet:'学习方式',layer:'长期'}]}
const decision=validateDecision(await inferPreference(packet),packet)
assert.equal(decision?.action,'narrow')
assert.equal(decision.subject,'国家电网二批电工类考试')
assert.equal(decision.facet,'学习方式')
console.log('Luna semantic probe passed')
