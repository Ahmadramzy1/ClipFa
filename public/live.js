import {liveChannels,registryFor} from './core.js'

const source='https://streamfa.com/api/streams/live'

export async function fetchLive({pages=false,request=fetch,now=Date.now()}={}){
  const url=(pages?'https://proxy.cors.dev/':'')+source+'?ts='+now
  const response=await request(url,{
    credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',
    signal:AbortSignal.timeout(15000),headers:{accept:'application/json'}
  })
  if(!response.ok)throw Error('StreamFa HTTP '+response.status)
  const rows=await response.json()
  if(!Array.isArray(rows)||rows.length>10000||rows.some(row=>!Array.isArray(row?.platforms)))throw Error('Invalid StreamFa list')
  const channels=liveChannels(rows)
  if(!channels.length&&rows.some(r=>r.platforms.some(p=>p.platform==='kick')))throw Error('Unrecognized Kick channel URLs')
  return {channels,liveAt:now,sourceError:false}
}

// Keep the latest online list distinct from every channel ever observed.
export function mergeLive(feed,live){
  if(!live)return feed
  const useLive=live.liveAt>=(feed.liveAt??feed.updated??0)
  const current=useLive?live:feed
  const bySlug=new Map()
  for(const entry of [...(feed.registry||[]),...(live.registry||[])]){
    if(!/^[a-z0-9_-]+$/i.test(entry?.slug||''))continue
    const saved=bySlug.get(entry.slug)
    if(!saved||saved.lastSeen<entry.lastSeen)bySlug.set(entry.slug,entry)
  }
  const channels=current.channels
  const liveAt=current.liveAt??current.updated
  const registry=registryFor({registry:[...bySlug.values()],channels:[]},channels,liveAt)
  return {...feed,channels,registry,liveAt,sourceError:current.sourceError||false}
}
