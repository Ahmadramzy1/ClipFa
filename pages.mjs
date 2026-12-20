import {cp,copyFile,readFile,writeFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {refresh,getJSON,unexpired} from './public/core.js'
import {load} from './collector.mjs'

const base=process.env.PAGES_BASE
const initial=process.env.CLIPFA_INITIAL_FEED?.trim()
let previous
if(!base)previous=await load()
else if(initial&&process.env.GITHUB_EVENT_NAME==='push'){
  previous=JSON.parse(gunzipSync(Buffer.from(initial,'base64')))
}else{
  const url=new URL('feed.json',base.replace(/\/?$/,'/'))
  url.searchParams.set('at',Date.now())
  try{previous=await getJSON(url)}
  catch(error){
    if(error.status!==404||!initial)throw error
    previous=JSON.parse(gunzipSync(Buffer.from(initial,'base64')))
  }
}
if(!Array.isArray(previous.clips)||!Array.isArray(previous.registry))throw Error('Invalid starting state')
let result=previous
if(base && (process.env.GITHUB_EVENT_NAME!=='push'||!previous.updated||!unexpired(previous.clips).length)){
  result=await refresh(previous,{progress:p=>{if(p.done%25===0)console.log(p.done,'/',p.total)}})
  if(!result.clips.length&&result.checked>100)throw Error('Empty Kick archive across all channels. Check clip responses before publishing.')
  if(result.sourceError||result.failed)console.log('::warning::StreamFa unavailable: '+result.sourceError+', failed channels: '+result.failed)
}
result.clips=unexpired(result.clips)
console.log('Live',result.channels.length,'tracked',result.registry.length,'clips',result.clips.length,'failed',result.failed)
await cp('public','dist',{recursive:true})
await copyFile('schedule.mjs','dist/schedule.js')
// Keep browser module imports on the same release as the entry point.
const version=process.env.GITHUB_SHA?.slice(0,12)||'local'
for(const file of ['app.js','pages.js','live.js']){
  const code=await readFile('public/'+file,'utf8')
  await writeFile('dist/'+file,code.replace(/'(\.\/\w+\.js)'/g,(_,src)=>"'"+src+"?v="+version+"'"))
}
const html=(await readFile('public/index.html','utf8'))
  .replace('./app.js','./app.js?v='+version)
  .replace('<html lang=', '<html data-pages lang=')
  .replace('دکمهٔ به‌روزرسانی دستی همین کار را انجام می‌دهد.', 'با هر بار باز کردن صفحه یا زدن دکمهٔ دستی، فهرست زندهٔ استریم‌فا از طریق cors.dev دریافت می‌شود. دکمهٔ دستی سپس کلیپ‌های کانال‌های تازه و ذخیره‌شده را در همین مرورگر بررسی می‌کند. برای دریافت کلیپ‌ها صفحه را باز نگه دارید. آرشیو عمومی با اجرای GitHub Actions به‌روز می‌شود.')
await writeFile('dist/index.html',html)
await writeFile('dist/feed.json',JSON.stringify(result))
