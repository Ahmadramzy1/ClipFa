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
if(base && (process.env.GITHUB_EVENT_NAME!=='push'||!previous.updated)){
  result=await refresh(previous,{progress:p=>{if(p.done%25===0)console.log(p.done,'/',p.total)}})
  if(result.sourceError||result.failed)console.log('::warning::StreamFa unavailable: '+result.sourceError+', failed channels: '+result.failed)
}
result.clips=unexpired(result.clips)
console.log('Live',result.channels.length,'tracked',result.registry.length,'clips',result.clips.length,'failed',result.failed)
await cp('public','dist',{recursive:true})
await copyFile('schedule.mjs','dist/schedule.js')
const html=(await readFile('public/index.html','utf8'))
  .replace('<html lang=', '<html data-pages lang=')
  .replace('دکمهٔ به‌روزرسانی دستی همین کار را انجام می‌دهد.', 'دکمهٔ دستی کلیپ‌های کانال‌های شناخته‌شده را در همین مرورگر بررسی می‌کند. صفحه را تا پایان بررسی باز نگه دارید. فهرست عمومی و وضعیت زنده با اجرای GitHub Actions تغییر می‌کنند و ممکن است با تأخیر به‌روز شوند.')
await writeFile('dist/index.html',html)
await writeFile('dist/feed.json',JSON.stringify(result))
