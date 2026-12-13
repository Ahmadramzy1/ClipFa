const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export const HOUR=3600000, DAY=24*HOUR, RETENTION=3*DAY
export async function getJSON(url){
  for(let attempt=0;attempt<2;attempt++){
    try{
      const res=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',headers:{accept:'application/json'},signal:AbortSignal.timeout(18000)})
      if(!res.ok){
        await res.body?.cancel()
        throw Object.assign(new Error('HTTP '+res.status),{status:res.status,retryAfter:res.headers.get('retry-after')})
      }
      return await res.json()
    }catch(e){
      if(attempt || e.status<500)throw e
      await sleep(1200)
    }
  }
}
const str=(s,n=200)=>String(s??'').trim().slice(0,n)
const count=x=>Math.max(0,Math.floor(Number(x)||0))
function media(value){
  try{
    const u=new URL(value)
    if(u.protocol==='https:' && ['files.kick.com','clips.kick.com','web.kick.com','images.kick.com'].includes(u.hostname))return u.href
  } catch{}
  return ''
}
export function liveChannels(list){
  if(!Array.isArray(list))throw Error('Invalid live list')
  const all=new Map()
  for(const row of list){
    for(const p of row.platforms||[]){
      if(p.platform!=='kick')continue
      const slug=/^https:\/\/(?:www\.)?kick\.com\/([\w-]+)\/?$/i.exec(p.stream_url)?.[1].toLowerCase()
      if(!slug)continue
      const title=str(p.title,500)
      all.set(slug,{slug,title,marked:/persian|farsi|فارسی/i.test(title),name:str(row.display_name)||slug,
        avatar:media(p.avatar_url),category:str(p.category),thumbnail:media(p.thumbnail_url),
        start:Date.parse(p.started_at)||0,viewers:count(p.viewer_count)})
    }
  }
  if(list.length && !list.some(r=>Array.isArray(r.platforms)))throw Error('Invalid platform list')
  return [...all.values()].sort((a,b)=>b.viewers-a.viewers)
}

export function registryFor(old,channels,now){
  const seen=new Map()
  for(const c of [...(old.registry||[]),...old.channels,...channels]){
    const slug=c.slug?.toLowerCase()
    if(!slug||!/^[\w-]+$/.test(slug))continue
    const {name,avatar,category,marked}=c
    seen.set(slug,{slug,name,avatar,category,marked,lastSeen:c.lastSeen||old.updated||now})
  }
  for(const ch of channels)seen.get(ch.slug).lastSeen=now
  return [...seen.values()].sort((a,b)=>b.lastSeen-a.lastSeen||a.slug.localeCompare(b.slug))
}
export function unexpired(clips,now=Date.now()){
  return clips.filter(c=>c.created>now-RETENTION)
}

export async function scan(channel,get,now,accept){
  const base='https://kick.com/api/v2/channels/'+channel.slug
  const cutoff=now-DAY
  const cursors=new Set()
  let cursor=''
  do{
    const params=new URLSearchParams({sort:'date',time:'day'})
    if(cursor)params.set('cursor',cursor)
    const body=await get(base+'/clips?'+params)
    if(!Array.isArray(body?.clips))throw Error('Invalid clip response')
    for(const c of body.clips){
      const created=Date.parse(c.created_at)
      if(!Number.isFinite(created)||created<cutoff||created>now||
        (c.privacy && c.privacy!=='public') || !/^clip_[a-z0-9_-]+$/i.test(c.id) ||
        (c.channel?.slug && c.channel.slug.toLowerCase()!==channel.slug))continue
      accept({id:c.id,slug:channel.slug,session:str(c.livestream_id),marked:channel.marked,created,
        title:str(c.title)||'کلیپ '+channel.name,name:str(c.channel?.username)||channel.name,
        avatar:media(c.channel?.profile_picture)||channel.avatar,category:str(c.category?.name)||channel.category,
        image:media(c.thumbnail_url),video:media(c.video_url||c.clip_url),duration:count(c.duration),
        views:count(c.view_count??c.views),creator:str(c.creator?.username)})
    }
    cursor=body.nextCursor
    if(cursor && cursors.has(cursor))throw Error('Repeated clip cursor')
    cursors.add(cursor)
  }while(cursor)
}
export function retryDelay(header,now){
  const value=Number(header)
  if(value>0)return Math.ceil(value*1000)
  const date=Date.parse(header)
  return date>now ? date-now : 65000
}
export async function refresh(old,{get=getJSON,now=Date.now(),pause=850,progress=()=>{},wait=sleep,discover=true,onChannels=()=>{}}={}){
  let channels=old.channels,sourceError=false
  if(discover)try{channels=liveChannels(await get('https://streamfa.com/api/streams/live'))}
  catch(e){sourceError=true;console.warn('StreamFa',e.message)}
  const registry=registryFor(old,sourceError||!discover?[]:channels,now)
  const liveAt=discover&&!sourceError?now:old.liveAt||old.updated
  onChannels({channels,registry,liveAt,sourceError})
  const archive=new Map(unexpired(old.clips,now).map(c=>[c.id,c]))
  const online=new Set(channels.map(c=>c.slug))
  const jobs=[...channels,...registry.filter(c=>!online.has(c.slug))]
  let failed=0,done=0,index=0,blocked=false,added=0
  let nextStart=0,retryAt=0
  const report=()=>progress({done,total:jobs.length,added,failed,retryAt})
  // Share one rate limit across channels and every continuation page.
  async function request(url){
    for(let attempt=0;;attempt++){
      while(!blocked && Math.max(nextStart,retryAt)>Date.now()){
        await wait(Math.max(1,Math.max(nextStart,retryAt)-Date.now()))
      }
      if(blocked)throw Error('Paused')
      nextStart=Date.now()+pause
      try{return await get(url)}
      catch(e){
        if(e.status!==429||attempt>=2)throw e
        const delay=retryDelay(e.retryAfter,Date.now())
        if(delay>15*60000)throw e
        retryAt=Math.max(retryAt,Date.now()+delay)
        report()
      }
    }
  }
  report()
  async function worker(){
    while(index<jobs.length){
      const ch=jobs[index++]
      if(blocked){failed++;done++;continue}
      try{
        await scan(ch,request,now,item=>{
          if(!archive.has(item.id))added++
          archive.set(item.id,item)
        })
      }catch(e){
        failed++
        if(e.status===429||e.status===403||(!discover&&e instanceof TypeError&&done<3))blocked=true
        console.warn(ch.slug,e.message)
      }
      done++
      report()
    }
  }
  await Promise.all(Array.from({length:3},worker))
  const clips=[...archive.values()].sort((a,b)=>b.created-a.created)
  const success=jobs.length?failed<jobs.length:!sourceError
  return {channels,registry,liveAt,clips,updated:success?now:old.updated,attempt:now,sourceError,failed,added,checked:jobs.length}
}
