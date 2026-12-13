import http from 'node:http'
import {readFile} from 'node:fs/promises'
import {load,sync,registryFor,unexpired,persist,RETENTION} from './collector.mjs'
import {fetchLive,mergeLive} from './public/live.js'
import {scheduler} from './schedule.mjs'

const host=process.env.HOST || '127.0.0.1', port=Number(process.env.PORT||4317)
const mime={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css',svg:'image/svg+xml',png:'image/png',woff2:'font/woff2'}
let state=await load(),progress=null,storageError=false
state.registry=registryFor(state,[],Date.now())
let writing=Promise.resolve()
function serialize(task){
  writing=writing.then(task).catch(e=>{storageError=true;console.error(e.message)})
  return writing
}
const clock=scheduler(Date.now(),()=>serialize(async()=>{
  try{
    const next=await sync(state,p=>progress=p,listing=>{state=mergeLive(state,listing)},clips=>{state={...state,clips}})
    state=mergeLive(next,state)
    storageError=false
  }finally{progress=null}
}))
function tick(){
  const now=Date.now()
  clock.tick(now)
  if(!clock.busy && state.clips.at(-1)?.created<=now-RETENTION){
    serialize(async()=>{
      const clean={...state,clips:unexpired(state.clips)}
      await persist(clean)
      state=clean
      storageError=false
    })
  }
}
function json(res,body,status=200){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
  res.end(JSON.stringify(body))
}
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' https://*.kick.com; media-src 'self' blob: https://*.kick.com; connect-src 'self' https://*.kick.com; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
  try{
    const {pathname:path,searchParams}=new URL(req.url,'http://localhost')
    if(path==='/api/refresh' && req.method==='POST'){
      if(req.headers['x-clipfa-refresh']!=='1'||req.headers['sec-fetch-site']==='cross-site')return res.writeHead(403).end()
      const started=clock.manual()
      return json(res,{started,busy:clock.busy,next:clock.next},202)
    }
    if(!['GET','HEAD'].includes(req.method))return res.writeHead(405).end()
    if(path==='/api/feed'){
      if(req.method==='GET' && searchParams.get('live')==='1'){
        try{
          const listing=await fetchLive()
          state=mergeLive(state,listing)
          void serialize(()=>persist(state))
        }catch(e){state={...state,sourceError:true}}
      }
      return json(res,{...state,clips:unexpired(state.clips),busy:clock.busy,progress,next:clock.next,storageError})
    }
    const name=path==='/'?'index.html':path.slice(1)
    const type=mime[name.split('.').pop()]
    if(!/^[a-z0-9_-]+\.[a-z0-9]+$/i.test(name)||!type)return res.writeHead(404).end()
    const file=await readFile(new URL('./public/'+name,import.meta.url))
    res.writeHead(200,{'Content-Type':type,'Cache-Control':/woff2|png|hls\.js/.test(name)?'public, max-age=86400':'no-cache'})
    res.end(file)
  }catch{res.writeHead(404).end()}
})
server.listen(port,host,()=>{
  console.log('ClipFa  http://'+host+':'+port)
  tick()
  setInterval(tick,1000)
})
