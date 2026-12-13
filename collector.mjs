import {readFile,writeFile,rename,mkdir} from 'node:fs/promises'
import {refresh,unexpired} from './public/core.js'
export * from './public/core.js'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

export const storePath=resolve(process.env.DATA_DIR || fileURLToPath(new URL('./data',import.meta.url)))
export const empty={registry:[],channels:[],clips:[],updated:0,attempt:0,failed:0}
export async function load(){
  try{return JSON.parse(await readFile(resolve(storePath,'feed.json'),'utf8'))}
  catch(e){if(e.code==='ENOENT')return empty;throw e}
}
export async function persist(state){
  await mkdir(storePath,{recursive:true})
  const target=resolve(storePath,'feed.json')
  await writeFile(target+'.tmp',JSON.stringify(state))
  await rename(target+'.tmp',target)
}
export async function sync(old,progress,onChannels,onClips){
  const next=await refresh(old,{progress,onChannels,onClips})
  next.clips=unexpired(next.clips)
  await persist(next)
  console.log(new Date().toISOString(),next.channels.length,'live,',next.registry.length,'tracked,',next.clips.length,'clips,',next.added,'new,',next.failed,'failed')
  return next
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const state=await sync(await load(),p=>{if(p.done%10===0)console.log(p)})
  if(state.sourceError||state.failed)process.exitCode=1
}
