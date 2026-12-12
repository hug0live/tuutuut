import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'

// Bundle the application modules from disk. Mutations never touch the checkout.
export async function engine(mutation, dev = false) {
  let changed = false
  const bundle = await build({
    stdin: { contents: [
      'export * from "./src/engine/lifecycle"',
      'export * from "./src/engine/devBoardSocket"',
      'export * from "./src/engine/btBoard"',
      'export * from "./src/engine/provider"',
      'export * from "./src/engine/forecasts"',
      'export * from "./src/engine/schedule"',
      'export * from "./src/services/api/adapters/transportAdapter"',
    ].join('\n'), resolveDir: process.cwd() },
    define: { 'import.meta.env': JSON.stringify({DEV:dev}) },
    bundle: true, platform: 'node', format: 'esm', write: false,
    plugins: mutation ? [{name:'mutate', setup(context) {
      context.onLoad({filter: /provider\.ts$/}, async ({path}) => {
        const original = await readFile(path, 'utf8')
        const contents = original.replace(mutation[0], mutation[1])
        changed = contents !== original
        return {contents,loader:'ts'}
      })
    }}] : []
  })
  if (mutation && !changed) throw Error('Mutation not applied')
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
}

export const now = Date.parse('2026-12-11T20:56:35Z')
export const profiles = [[91,38666,'T1'],[101,23931,'A'],[4,42,'59']]
export function sample([networkId,lineId,routeName]=profiles[1], time=now) {
  const limits = {maxSpeed:20,errorM:10,budgetMs:60000,maxGapMs:30000,radius:10}
  const route = {networkId,lineId,pathRef:'S',direction:'0',shape:[[0,0],[900,0],[1000,0]],limits}
  const proof = {networkId,lineId,markerId:'M',vehicleId:1,ref:'V',journeyRef:'C',pathRef:'S',
    serviceDate:'2026-12-11',active:true,certified:true,served:true,status:'online',direction:'0',
    destination:'T',target:{stopRef:'P',stopOrder:2,x:900},position:{x:220,y:0,type:'GPS'},
    confirmedAt:time,expires:time+60000,window:[time,time]}
  const link = {networkId,lineId,route:routeName,networkRef:'N',reference:'L',mode:'TRAMWAY',
    revision:'r',from:time-1000,until:time+120000,source:'test'}
  return {proof,route,link}
}
export async function published(api, profile, change=()=>{}) {
  const {proof,route,link} = sample(profile)
  const {networkId,lineId} = link
  const info = {proof,route,distances:[0,900]}
  change(info)
  const oldFetch = globalThis.fetch, oldNow = Date.now
  try {
    Date.now = () => now
    globalThis.fetch = async path => {
      if (path === 'catalog') return Response.json({
        source:{timezone:'Europe/Paris'},stops:[{id:'A',name:'A',lat:45,lon:3},{id:'P',name:'P',lat:45.1,lon:3}],
        lines:[{id:link.route,shortName:link.route,patterns:[{id:'S',stopIds:['A','P'],directionId:'0'}]}],
      })
      if (path === '/api/bus-tracker/networks/'+networkId+'?withDetails=true')
        return Response.json({id:networkId,ref:'N',countryCode:'FR',timezone:'Europe/Paris',
          operators:[],lines:[{id:lineId,type:'TRAMWAY',archivedAt:null,references:['L']}]})
      if (path !== '/api/bus-tracker/lines/'+lineId+'/online-vehicles') throw Error(path)
      return Response.json([{id:1,networkId,ref:'V',type:'TRAMWAY',archivedAt:null,
        activity:{lineId,status:'online',markerId:'M',position:{latitude:45,longitude:3}}}])
    }
    const adapter = api.createTransportAdapter({networkId,catalogUrl:'catalog',
      access:{bindings:[link],proof:()=>info}})
    return await adapter.getRealtimeVehicles(link.route,'0','P')
  } finally {globalThis.fetch = oldFetch; Date.now = oldNow}
}
