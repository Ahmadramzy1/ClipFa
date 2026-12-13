import {refresh,unexpired} from './core.js'
import {nextRun} from './schedule.js'
const cacheKey='clipfa.manual.v1'
let local=null,published=null,lastRead=0
try{local=JSON.parse(localStorage.getItem(cacheKey))}catch{}
function save(){
  try{localStorage.setItem(cacheKey,JSON.stringify(local))}catch{}
}
export async function read(force=false){
  const now=Date.now()
  if(!published||force||now-lastRead>240000){
    const r=await fetch('./feed.json?rev='+Math.floor(now/60000),{cache:'no-store'})
    if(!r.ok)throw Error('Feed unavailable')
    published=await r.json()
    lastRead=now
  }
  const out={...published,published:published.updated,next:nextRun(now),busy:false}
  if(local){
    local.clips=unexpired(local.clips,now)
    if(local.clips.length===0&&local.updated<=published.updated)local=null
    save()
  }
  const newer=local&&local.attempt>published.attempt
  const extra=local?.clips||[]
  const combined=newer?[...published.clips,...extra]:[...extra,...published.clips]
  out.clips=Array.from(new Map(unexpired(combined,now).map(c=>[c.id,c])).values()).sort((a,b)=>b.created-a.created)
  if(newer){
    for(const k of ['failed','checked','added','updated','attempt'])out[k]=local[k]
  }
  return out
}
export async function scanKnown(progress){
  const old=await read(true)
  const {clips,updated,attempt,failed,checked,added}=await refresh(old,{discover:false,progress})
  local={clips,updated,attempt,failed,checked,added}
  save()
}
