import {refresh,unexpired} from './core.js'
import {fetchLive,mergeLive} from './live.js'
import {nextRun} from './schedule.js'
const cacheKey='clipfa.manual.v1'
const liveKey='clipfa.streamfa.v1'
let storageError=false
let local=null,published=null,lastRead=0,live=null,liveFailed=false,liveSeq=0
try{
  const cached=JSON.parse(localStorage.getItem(liveKey))
  if(Array.isArray(cached?.channels)&&Array.isArray(cached?.registry))live=cached
}catch{}
async function updateLive(){
  const seq=++liveSeq
  try{
    const snapshot=await fetchLive({pages:true})
    if(seq!==liveSeq)return
    live=mergeLive(live||{channels:[],registry:[],liveAt:0},snapshot)
    liveFailed=false
    try{localStorage.setItem(liveKey,JSON.stringify(live))}catch{}
  }catch(e){
    if(seq===liveSeq)liveFailed=true
    console.warn('StreamFa',e.message)
  }
}
try{local=JSON.parse(localStorage.getItem(cacheKey))}catch{}
function save(){
  try{localStorage.setItem(cacheKey,JSON.stringify(local));storageError=false}
  catch{storageError=true}
}
export async function read(force=false){
  const now=Date.now()
  const fresh=force?updateLive():null
  if(!published||force||now-lastRead>240000){
    try{
      const r=await fetch('./feed.json?rev='+now,{cache:'no-store',signal:AbortSignal.timeout(15000)})
      if(!r.ok)throw Error('Feed unavailable')
      published=await r.json()
      lastRead=now
    }catch(error){
      if(!published)throw error
    }
  }
  await fresh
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
  // "updated" may refer to a local clip scan, not the live channel timestamp.
  out.liveAt=published.liveAt??published.updated
  const merged=mergeLive(out,live)
  if(liveFailed)merged.sourceError=true
  merged.storageError=storageError
  return merged
}
export async function scanKnown(progress,onChannels){
  const old=await read(true)
  onChannels(old)
  const cache=local?.tails||{}
  const started=Date.now()
  const result=await refresh(old,{discover:false,pages:true,progress,cache,onClips(clips,added){
    // Persist each new page before starting the next one, even if the tab closes.
    local={clips,added,attempt:started,updated:old.updated,failed:0,checked:0}
    save()
    onChannels({...old,clips,added,storageError})
  }})
  const {clips,updated,attempt,failed,checked,added,tails}=result
  local={clips,updated,attempt,failed,checked,added,tails}
  save()
}
