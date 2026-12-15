import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'

test('Pages and Vercel run the same live build and expose Retry-After',async()=>{
  const read=file=>readFileSync(file,'utf8')
  const pages=read('.github/workflows/deploy-pages.yml')
  const vercel=JSON.parse(read('vercel.json'))
  const live=JSON.parse(read('package.json')).scripts['build:live']
  assert.ok(pages.includes('run: '+vercel.buildCommand+'\n'))
  assert.match(pages,/VITE_BT_PAGES: "true"/)
  assert.match(pages,/cron:/)
  assert.match(live,/prepare_tcl_snapshot.sh --all && VITE_BT_PROD_GPS=true npm run build/)
  assert.doesNotMatch(read('scripts/prepare_tcl_snapshot.sh'),/GTFS_SERVICE_DATE=\d{8}/)
  for(const flag of ['true','false']){
    const b=await build({entryPoints:['src/engine/acquisition.ts'],bundle:true,format:'esm',write:false,
      define:{'import.meta.env':JSON.stringify({PROD:true,VITE_BT_PAGES:flag})}})
    const {trackerApi}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].contents).toString('base64'))
    assert.equal(trackerApi,(flag==='true'?'https://tuutuut-six.vercel.app':'')+'/api/bus-tracker')
  }
  assert.equal(vercel.rewrites[0].destination,'https://bus-tracker.fr/api/:match*')
  assert.equal(vercel.headers[0].source,vercel.rewrites[0].source)
  assert.deepEqual(vercel.headers[0].headers.map(h=>h.value),['https://hug0live.github.io','Retry-After'])
})
