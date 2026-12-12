import {test} from 'node:test'
import assert from 'node:assert/strict'
import {engine, profiles, published} from './audit-lib.mjs'

// Do not count bundling errors or a crashing provider as a detected mutation.
async function observe(api) {
  const observations=[]
  for(const profile of profiles) observations.push({
    network: profile[0],
    valid: (await published(api,profile)).map(v=>[v.vehicleId,v.lineId,v.stopIdNext]),
    expired: (await published(api,profile,({proof})=>proof.window=proof.window.map(t=>t-60000))).length,
    computed: (await published(api,profile,({proof})=>proof.position.type='COMPUTED')).length,
  })
  return observations
}
const expected = profiles.map(([network,,route])=>({network,valid:[['1',route,'P']],computed:0,expired:0}))
const original = await observe(await engine())
test('strict positive and negative oracle on all networks',()=>assert.deepEqual(original,expected))
const anchor = 'const decision = assess(proof, route, tracks, at)'
const mutants = [
  ['computed as GPS', "if (proof.position.type === 'COMPUTED') proof.position.type = 'GPS'", r=>r.computed===1],
  ['redate stale GPS', 'proof.window = [at,at]', r=>r.expired===1],
  ['only T2C', 'if (this.network !== 101) continue', r=>r.network!==101 && !r.valid.length],
  ['abstention', 'continue', r=>!r.valid.length],
  ...profiles.map(([n])=>['missing network '+n, 'if (this.network === '+n+') continue', r=>r.network===n && !r.valid.length]),
]
for(const [name,change,affected] of mutants) {
  test('kill mutation: '+name,async()=>{
    assert.deepEqual(original,expected)
    const result = await observe(await engine([anchor,change+'\n        '+anchor]))
    assert.notDeepEqual(result, expected)
    for (const [i,row] of result.entries()) {
      if (name==='only T2C' && row.network===101 || name.startsWith('missing') && name!=='missing network '+row.network)
        assert.deepEqual(row, expected[i])
      else assert.ok(affected(row))
    }
  })
}
