import test from 'node:test'
import assert from 'node:assert/strict'
import {empty,liveChannels,refresh as refreshKick,HOUR,unexpired,retryDelay} from './collector.mjs'

// Keep scenario fixtures keyed by slug while exercising the numeric channel API.
const ids=new Map()
function idFor(slug){
 if(!ids.has(slug))ids.set(slug,ids.size+1)
 return ids.get(slug)
}
function refresh(old,{get,...opts}){
 return refreshKick(old,{...opts,get:async url=>{
   const u=new URL(url)
   if(u.hostname==='streamfa.com')return get(url)
   if(u.hostname==='kick.com'){
     const slug=u.pathname.split('/').at(-1)
     return {slug,id:idFor(slug)}
   }
   assert.equal(u.hostname,'web.kick.com')
   const slug=[...ids].find(([,id])=>id===Number(u.pathname.split('/')[4]))[0]
   const page=await get('https://web.kick.com/api/v1/channels/'+slug+'/clips'+u.search)
   return {data:{clips:page.clips,cursor:page.nextCursor}}
 }})
}

const now=Date.parse('2026-12-13T14:00:00Z')
const iso=t=>new Date(t).toISOString()
const channel=(slug,title='FaRsI',count=13)=>({display_name:slug,platforms:[
 {platform:'kick',stream_url:'https://kick.com/'+slug,title,viewer_count:count,started_at:iso(now-HOUR)},
 {platform:'twitch',stream_url:'https://twitch.tv/'+slug}]})
const clip=(id,session='45',views=0)=>({id:'clip_'+id,privacy:'public',livestream_id:session,views_count:views,created_at:iso(now-60000)})
const run=(old,get,time=now)=>refresh(old,{get,now:time,pause:0})
test('Only Kick, deduplicate, detect Persian titles and rank by viewers',()=>{
 const ch=liveChannels([channel('one'),channel('two','GTA',60),channel('One'),channel('uk','[PERSIAN]'),channel('fa','فارسی'),channel('bad/other')])
 assert.deepEqual(ch.map(x=>x.slug),['two','one','uk','fa'])
 assert.deepEqual(ch.map(x=>x.marked),[false,true,true,true])
})

import {nextRun,scheduler} from './schedule.mjs'
test('All public broadcasts in the past 24h, every page, deduplicated',async()=>{
 const a=await run(empty,async u=>{
  if(u.includes('streamfa'))return [channel('a')]
  assert.match(u,/clips\?sort=date&time=day/)
  if(u.includes('cursor='))return {clips:[clip('2'),clip('1'),{...clip('before','3'),created_at:iso(now-24*HOUR)}]}
  return {clips:[clip('1'),clip('other','32'),{...clip('3'),privacy:'private'},
    {...clip('4'),channel:{slug:'other'}},{...clip('old'),created_at:iso(now-24*HOUR-1)},
    {...clip('future'),created_at:iso(now+1000)}],nextCursor:'{"view":0,"id":"x"}'}
 })
 assert.equal(a.failed,0)
 assert.deepEqual(a.clips.map(c=>c.id),['clip_1','clip_other','clip_2','clip_before'])
 assert.equal(a.added,4)
})
test('Expire at 72 hours and keep the 24 to 72 hour archive independently of polling',()=>{
 const list=[23,24,48,71,72,73].map(t=>({id:t,created:now-t*HOUR}))
 assert.deepEqual(unexpired(list,now).map(c=>c.id),[23,24,48,71])
 assert.equal(unexpired(list,now+HOUR-1).length,4)
 assert.equal(unexpired(list,now+HOUR).length,3)
})
test('Persist across several offline rounds including a restart, then discover a new clip',async()=>{
 const before=await run(empty,async u=>u.includes('streamfa')?[channel('a')]:{clips:[clip('first')]})
 const offline=await run(before,async u=>u.includes('streamfa')?[channel('b')]:{clips:[]},now+HOUR)
 const after=await run(JSON.parse(JSON.stringify(offline)),async u=>{
  if(u.includes('streamfa'))return []
  return {clips:u.includes('/a/')?[{...clip('final'),created_at:iso(now+29*HOUR)}]:[]}
 },now+30*HOUR)
 assert.equal(after.channels.length,0)
 assert.equal(after.registry.length,2)
 assert.equal(after.checked,2)
 assert.deepEqual(after.clips.map(c=>c.id),['clip_final','clip_first'])
 assert.equal(after.added,1)
 assert.equal(after.registry.find(c=>c.slug==='a').lastSeen,now)
})
test('Live and saved copies of a channel are scanned once and its counters refreshed',async()=>{
 const first=await run(empty,async u=>u.includes('streamfa')?[channel('a')]:{clips:[clip('1')]})
 const second=await run(first,async u=>u.includes('streamfa')?[channel('a')]:{clips:[clip('1','45',7)]},now+HOUR)
 assert.equal(second.checked,1)
 assert.equal(second.added,0)
 assert.equal(second.clips[0].views,7)
})
test('Failed discovery does not stop saved channels',async()=>{
 const initial=await run(empty,async u=>u.includes('streamfa')?[channel('a')]:{clips:[]})
 const result=await run(initial,async u=>u.includes('streamfa')?{}:{clips:[clip('keep')]},now+HOUR)
 assert.equal(result.sourceError,true)
 assert.equal(result.registry.length,1)
 assert.equal(result.clips[0].id,'clip_keep')
})
test('A repeating cursor is flagged and already received items survive',async()=>{
 const result=await run(empty,async u=>u.includes('streamfa')?[channel('a')]:{clips:[clip('1')],nextCursor:'same'})
 assert.equal(result.failed,1)
 assert.equal(result.clips.length,1)
})
test('Six Tehran times, midnight and next day, independent of host timezone',()=>{
 let t=Date.parse('2026-12-13T15:59:59.999+03:30')
 for(const hhmm of ['16:00','16:30','17:00','23:00','23:30','00:00','16:00']){
  const date=t>=Date.parse('2026-12-13T23:30:00+03:30')?'2026-12-14':'2026-12-13'
  t=nextRun(t)
  assert.equal(t,Date.parse(date+'T'+hhmm+':00+03:30'))
 }
})
test('Manual updates coalesce, retain scheduled deadline and queue a colliding scheduled job',async()=>{
 let release,runs=0
 const s=scheduler(now,async()=>{runs++;await new Promise(r=>release=r)})
 const deadline=s.next
 assert.equal(s.manual(),true)
 assert.equal(s.manual(),false)
 assert.equal(s.next,deadline)
 s.tick(deadline-1)
 assert.equal(s.next,deadline)
 s.tick(deadline)
 s.tick(deadline+1)
 assert.equal(runs,1)
 release()
 await new Promise(r=>setImmediate(r))
 assert.equal(runs,2)
 assert.equal(s.next,deadline+30*60000)
 release()
 await new Promise(r=>setImmediate(r))
 assert.equal(s.busy,false)
})

test('Rate limit on a later page waits and retries exactly that page',async()=>{
 let tries=0,paused=false
 const result=await refresh(empty,{now,pause:0,progress:p=>{if(p.retryAt)paused=true},get:async u=>{
   if(u.includes('streamfa'))return [channel('a')]
   if(!u.includes('cursor='))return {clips:[clip('first')],nextCursor:'next'}
   if(++tries===1)throw Object.assign(Error('busy'),{status:429,retryAfter:'0.005'})
   return {clips:[clip('second')]}
 }})
 assert.equal(tries,2)
 assert.equal(paused,true)
 assert.equal(result.failed,0)
 assert.equal(result.added,2)
 assert.equal(retryDelay('8',now),8000)
 assert.equal(retryDelay(new Date(now+7000).toUTCString(),now),7000)
 assert.equal(retryDelay(null,now),65000)
})
test('Distinct returning channels do not shrink the stored list',async()=>{
 const feed=async (prev,names,t)=>run(prev,async u=>u.includes('streamfa')?names.map(s=>channel(s)):{clips:[]},t)
 const first=await feed(empty,['one','two'],now)
 const second=await feed(first,['three','two'],now+HOUR)
 const third=await feed(second,['ONE'],now+2*HOUR)
 assert.equal(third.checked,3)
 assert.deepEqual(third.registry.map(c=>c.slug),['one','three','two'])
 assert.equal(third.channels.length,1)
})

test('Clip phase uses the refreshed list without repeating discovery',async()=>{
 const old=await run(empty,async u=>u.includes('streamfa')?[channel('saved')]:{clips:[]})
 const latest=await run(old,async u=>u.includes('streamfa')?[channel('live')]:{clips:[]})
 const visited=[]
 const manual=await refresh(latest,{discover:false,pause:0,now:now+HOUR,get:async u=>{
   visited.push(new URL(u).hostname)
   return {clips:[clip(u.includes('/saved/')?'past':'current')]}
 }})
 assert.deepEqual(visited,['web.kick.com','web.kick.com'])
 assert.equal(manual.added,2)
 assert.equal(manual.registry.length,2)
 assert.equal(manual.channels.length,1)
 assert.equal(manual.channels[0].slug,'live')
})
test('Pages assets resolve under the project path and the cron matches Tehran time',async()=>{
 const {readFile}=await import('node:fs/promises')
 const html=await readFile(new URL('public/index.html',import.meta.url),'utf8')
 assert.doesNotMatch(html,/(?:href|src)="\//)
 const workflow=await readFile(new URL('.github/workflows/pages.yml',import.meta.url),'utf8')
 const slots=Array.from(workflow.matchAll(/cron: '(\d+) ([\d,]+) \* \* \*'/g))
   .flatMap(([,m,h])=>h.split(',').map(hr=>(Number(hr)*60+Number(m)+210)%1440)).sort((a,b)=>a-b)
 assert.deepEqual(slots,[0,960,990,1020,1380,1410])
})

test('Pages reload and manual refresh request StreamFa before scanning clips and preserve offline channels',async t=>{
 const {mkdtemp,copyFile,rm}=await import('node:fs/promises')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const {pathToFileURL}=await import('node:url')
 const dir=await mkdtemp(join(tmpdir(),'clipfa-test-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 for(const name of ['package.json','public/pages.js','public/core.js','public/live.js','schedule.mjs']){
   await copyFile(new URL(name,import.meta.url),join(dir,name.split('/').pop().replace('schedule.mjs','schedule.js')))
 }
 const calls=[],storage=new Map()
 const response=body=>({ok:true,json:async()=>body})
 const stream=slug=>{
   const row=channel(slug)
   row.platforms[0].thumbnail_url='https://web.kick.com/api/v1/channels/'+idFor(slug)+'/thumbnail.jpeg?height=720'
   return row
 }
 let rows=[stream('first')]
 t.mock.method(globalThis,'fetch',async(url,options)=>{
   if(url.startsWith('./feed.json'))return response(empty)
   if(url.startsWith('https://kick.com/')){
     const slug=new URL(url).pathname.split('/').at(-1)
     return response({id:idFor(slug),slug})
   }
   if(url.startsWith('https://proxy.cors.dev/https://web.kick.com/')){
     const id=Number(url.split('/channels/')[1].split('/')[0])
     calls.push([...ids].find(pair=>pair[1]===id)[0])
     return response({data:{clips:[]}})
   }
   assert.match(url,/^https:\/\/proxy\.cors\.dev\/https:\/\/streamfa\.com\/api\/streams\/live\?ts=\d+$/)
   assert.equal(options.cache,'no-store')
   assert.equal(options.credentials,'omit')
   calls.push('streamfa')
   return response(rows)
 })
 const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)}})
 t.after(()=>{if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage})
 const path=pathToFileURL(join(dir,'pages.js')).href
 const page=await import(path)
 assert.equal((await page.read(true)).channels[0].slug,'first')
 rows=[stream('second')]
 await page.scanKnown(()=>{},state=>{
   calls.push('render')
   assert.deepEqual(state.channels.map(c=>c.slug),['second'])
   assert.equal(state.registry.length,2)
 })
 assert.deepEqual(calls,['streamfa','streamfa','render','second','first'])
 rows={error:true}
 const reloaded=await import(path+'?reload')
 const cached=await reloaded.read(true)
 assert.equal(cached.sourceError,true)
 assert.equal(cached.channels[0].slug,'second')
 rows=[]
 const quiet=await reloaded.read(true)
 assert.equal(quiet.sourceError,false)
 assert.equal(quiet.channels.length,0)
 assert.equal(quiet.registry.length,2)
})

test('Manual scans reuse only verified tails, expire them and recover late arrivals',async()=>{
 const base={...empty,channels:liveChannels([channel('a')])}
 let head='a',late=false,requests=0
 const get=async url=>{
   requests++
   return url.includes('cursor=')?{clips:late?[clip('late'),clip('b')]:[clip('b')]}:{clips:[clip(head)],nextCursor:'tail'}
 }
 const check=(old,minutes,cache=old.tails||{})=>refresh(old,{discover:false,get,pause:0,now:now+minutes*60000,cache})
 const first=await check(base,0)
 const second=await check(first,4)
 assert.equal(requests,3)
 assert.equal(second.tails.a.at,now)
 late=true
 const third=await check(second,10)
 assert.equal(third.added,1)
 head='new'
 await check(third,11)
 assert.equal(requests,7)
 await check({...third,clips:[]},11)
 assert.equal(requests,9)
 await check(third,12,null)
 assert.equal(requests,11)
})
test('Incomplete pagination publishes immediately and cannot suppress a later retry',async()=>{
 const order=[]
 const base={...empty,channels:liveChannels([channel('a')])}
 const first=await refresh(base,{now,pause:0,discover:false,cache:{},get:async u=>{
   if(u.includes('cursor=')){order.push('next');throw Error('interrupt')}
   return {clips:[clip('1')],nextCursor:'tail'}
 },onClips:clips=>order.push(clips[0].id)})
 assert.deepEqual(order,['clip_1','next'])
 assert.equal(first.failed,1)
 assert.equal(first.tails.a,undefined)
 const retry=await refresh(first,{now,pause:0,discover:false,cache:first.tails,get:async u=>
   u.includes('cursor=')?{clips:[clip('2')]}:{clips:[clip('1')],nextCursor:'tail'}})
 assert.equal(retry.clips.length,2)
 assert.equal(retry.added,1)
})
test('Highest viewer count first, offline last, isolated denial does not skip other channels',async()=>{
 const order=[]
 const base={...empty,channels:[{slug:'small',viewers:1},{slug:'big',viewers:100}],registry:[{slug:'saved'}]}
 const result=await refresh(base,{discover:false,now,pause:0,get:async u=>{
   const slug=new URL(u).pathname.split('/')[4]
   order.push(slug)
   if(slug==='big')throw Object.assign(Error('forbidden'),{status:403})
   return {clips:[clip(slug)]}
 }})
 assert.deepEqual(order,['big','small','saved'])
 assert.equal(result.failed,1)
 assert.equal(result.added,2)
})
test('Shared pacing backs off and gradually speeds up after healthy responses',async()=>{
 let count=0
 const intervals=[]
 const result=await refresh({...empty,channels:[{slug:'a',channelId:idFor('a')}]},{now,pause:5,discover:false,progress:p=>intervals.push(p.interval),get:async()=>{
   if(!count++)throw Object.assign(Error('slow'),{status:429,retryAfter:'0.001'})
   return {clips:[],nextCursor:count<=20?String(count):null}
 }})
 assert.equal(result.failed,0)
 assert.deepEqual(intervals,[5,10,8])
})

test('Kick Web clips use the numeric ID, encoded cursor and accurate 24h cutoff',async()=>{
 const requests=[]
 const result=await refreshKick({...empty,registry:[{slug:'saved'}]},{discover:false,now,pause:0,get:async url=>{
   requests.push(url)
   if(requests.length===1)return {slug:'saved',id:7608630}
   if(requests.length===2)return {data:{clips:[{...clip('fresh'),views_count:32,playback_url:'https://clips.kick.com/a.m3u8'}],cursor:'ab+/='}}
   if(requests.length===3)return {data:{clips:[clip('last'),{...clip('older'),created_at:iso(now-25*HOUR)}],cursor:'more'}}
   return {data:{clips:[{...clip('oldest'),created_at:iso(now-30*HOUR)}],cursor:'older'}}
 }})
 assert.equal(requests.length,4)
 assert.equal(requests[1],'https://web.kick.com/api/v1/channels/7608630/clips?sort=date&time=day')
 assert.equal(new URL(requests[2]).searchParams.get('cursor'),'ab+/=')
 assert.equal(result.registry[0].channelId,7608630)
 assert.equal(result.failed,0)
 assert.equal(result.clips.length,2)
 assert.equal(result.clips[0].video,'https://clips.kick.com/a.m3u8')
 assert.equal(result.clips[0].views,32)
})
