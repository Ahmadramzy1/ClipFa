'use strict'
const pages=document.documentElement.hasAttribute('data-pages')
const publicFeed=pages?import('./pages.js'):null
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)]
const icon=name=>'<svg aria-hidden="true" viewBox="0 0 24 24"><use href="./icons.svg#'+name+'"/></svg>'
$$('[data-i]').forEach(el=>el.outerHTML=icon(el.dataset.i))
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const num=n=>Number(n).toLocaleString('fa-IR')
const time=t=>new Date(t).toLocaleTimeString('fa-IR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Tehran'})
const norm=s=>s.toLowerCase().replace(/ي/g,'ی').replace(/ك/g,'ک').trim()
function ago(t){
  const m=Math.floor((Date.now()-t)/60000)
  return m<1?'همین الان':m<60?num(m)+' دقیقه پیش':m<1440?num(Math.floor(m/60))+' ساعت پیش':num(Math.floor(m/1440))+' روز پیش'
}
function lengthLabel(seconds){
  return [Math.floor(seconds/60),seconds%60].map(x=>String(x).padStart(2,'0')).join(':')
}
let gettingLive=false
let scope='online',manual=false,requestNo=0
let data={channels:[],clips:[],registry:[]},tab='clips',order='popular',filter={},limit=24,bookmarks=[],currentClip,player,msgTimer,refreshTimer
try{bookmarks=JSON.parse(localStorage.getItem('clipfa.saved')||'[]').map(c=>typeof c==='string'?c:c.id).filter(Boolean)}catch{}
const isSaved=id=>bookmarks.includes(id)
function toast(text){
  const el=$('#toast')
  ;(document.querySelector('dialog[open]')||document.body).append(el)
  el.textContent=text;el.hidden=false
  clearTimeout(msgTimer);msgTimer=setTimeout(()=>el.hidden=true,2300)
}
function toggle(c){
  const saved=isSaved(c.id)
  const next=saved?bookmarks.filter(id=>id!==c.id):[c.id,...bookmarks]
  try{localStorage.setItem('clipfa.saved',JSON.stringify(next))}
  catch{return toast('ذخیره در مرورگر امکان‌پذیر نیست')}
  bookmarks=next
  toast(saved?'از ذخیره‌شده‌ها حذف شد':'کلیپ ذخیره شد')
  render()
  if($('#player').open)saveButton()
}
const labels={clips:'کلیپ‌ها',live:'استریمرها',saved:'ذخیره‌شده‌ها'}
const url=c=>'https://kick.com/'+encodeURIComponent(c.slug)
const clipUrl=c=>url(c)+'/clips/'+encodeURIComponent(c.id)
function avatar(c,live){
  return '<div class="avatar '+(live?'live':'')+'" title="'+(live?'زنده در آخرین بررسی':esc(c.name))+'">'+(c.avatar?'<img loading="lazy" alt="" src="'+esc(c.avatar)+'" data-letter="'+esc(c.name[0])+'">':esc(c.name[0]))+'</div>'
}
function card(c,live){
  const isChannel=tab==='live',id=esc(isChannel?c.slug:c.id),saved=isSaved(c.id)
  const src=isChannel?(live?c.thumbnail:c.latestImage):c.image
  const name=esc(c.name),title=esc(c.title),category=esc(c.category||'KICK')
  const action=isChannel?'a href="'+url(c)+'" target="_blank" rel="noopener"':'button data-play="'+id+'"'
 const fallback='<span '+(src?'hidden':'')+' class="fallback">'+icon('monitor-play')+'<bdi>'+name+'</bdi><small dir="auto">'+category+'</small></span>'
  const metric=isChannel&&!live?num(c.clipCount)+' کلیپ':icon('eye')+num(isChannel?c.viewers:c.views)
  const shot='<'+action+' class="shot" aria-label="تماشا '+name+' '+title+'">'+
   (src?'<img loading="lazy" alt="" src="'+esc(src)+'">':'')+fallback+
   '<span class="go">'+icon('play')+'</span><span class="badge views">'+metric+'</span>'+
   (isChannel?(live?'<span class="badge live">زنده</span>':'<span class="badge offline">آفلاین</span>'):'<span dir="ltr" class="badge">'+lengthLabel(c.duration)+'</span>')+
   (isChannel?'</a>':'</button>')
  const caption=isChannel?'<a class="title" target="_blank" rel="noopener" href="'+url(c)+'">'+name+'</a><div class="meta"><bdi>'+category+'</bdi><span>'+(live?num(c.viewers)+' بیننده':ago(c.lastSeen))+'</span></div>':
   '<button class="title" dir="auto" title="'+title+'" data-play="'+id+'">'+title+'</button><div class="meta"><a title="کانال '+name+' در کیک" href="'+url(c)+'" target="_blank" rel="noopener">'+name+'</a><span>'+ago(c.created)+'</span></div>'
  const label=saved?'حذف از ذخیره‌شده‌ها':'ذخیرهٔ کلیپ'
  return '<article>'+shot+'<div class="by">'+avatar(c,live)+'<div class="caption">'+caption+'</div>'+
  (isChannel?'<a class="icon" aria-label="باز کردن کانال" href="'+url(c)+'" target="_blank" rel="noopener">'+icon('external-link')+'</a>':
  '<button aria-label="'+label+'" title="'+label+'" data-save="'+id+'" class="icon '+(saved?'booked':'')+'">'+icon('bookmark')+'</button>')+'</div></article>'
}
document.addEventListener('error',e=>{
 const img=e.target
 if(img.tagName!=='IMG')return
 if(img.closest('.avatar'))img.replaceWith(img.dataset.letter)
 else if(img.closest('.shot')){img.nextElementSibling.hidden=false;img.remove()}
},true)
function source(){
 if(tab==='live'){
   if(scope==='online')return data.channels
   const active=new Set(data.channels.map(c=>c.slug))
   const counts=new Map(),images=new Map()
   for(const c of data.clips){
     counts.set(c.slug,(counts.get(c.slug)||0)+1)
     if(c.image&&!images.has(c.slug))images.set(c.slug,c.image)
   }
   return data.channels.concat(data.registry.filter(c=>!active.has(c.slug)).map(c=>({
     ...c,clipCount:counts.get(c.slug)||0,latestImage:images.get(c.slug)
   })))
 }
 if(tab==='saved')return data.clips.filter(c=>isSaved(c.id))
 return data.clips
}
function render(){
 const live=tab==='live',saved=tab==='saved',q=norm($('#search').value)
 const active=new Map(data.channels.map(x=>[x.slug,x]))
 const isLive=c=>active.has(c.slug)
 const since=Date.now()-Number($('#range').value)*3600000
 let list=source().filter(c=>(live||saved||c.created>=since)&&(!filter.marked||c.marked)&&(!filter.only||isLive(c))&&
   (!filter.category||filter.category===c.category)&&(!filter.channel||filter.channel===c.slug)&&
   (!q||norm([c.title,c.slug,c.name,c.category,c.creator].join(' ')).includes(q)))
 if(!live)list.sort((a,b)=>(order==='popular'&&b.views-a.views)||b.created-a.created)
 $('nav .active')?.classList.remove('active')
 $('nav [data-tab="'+tab+'"]').classList.add('active')
 $$('nav button').forEach(b=>b.setAttribute('aria-current',b.classList.contains('active')?'page':'false'))
 $('#sectionTitle').textContent=labels[tab]
 $('#count').textContent=num(list.length)
 $('#period').hidden=live||saved
 $('#order').hidden=live
 $('#streamScope').hidden=!live
 $$('[data-scope]').forEach(b=>{b.classList.toggle('selected',scope===b.dataset.scope);b.setAttribute('aria-pressed',scope===b.dataset.scope)})
 $('[data-scope="all"]').innerHTML=icon('users')+'همه ('+num(data.registry.length)+')'
 $$('[data-order]').forEach(b=>{b.classList.toggle('selected',order===b.dataset.order);b.setAttribute('aria-pressed',b.classList.contains('selected'))})
 const filters=[filter.category,filter.channel,filter.marked&&'عنوان فارسی',filter.only&&'فقط زنده'].filter(Boolean)
 $('#filterNum').textContent=filters.length?num(filters.length):''
 $('#current').hidden=!filters.length
 $('#current').innerHTML=filters.map(x=>'<bdi>'+esc(x)+'</bdi>').join(' · ')+'<button id="undo">حذف فیلترها</button>'
 $('#grid').innerHTML=list.slice(0,limit).map(c=>card(c,isLive(c))).join('')
 $('#more').hidden=limit>=list.length
 $('#empty').hidden=list.length>0
 const initial=!data.updated&&data.busy
 const noSaved=saved&&!bookmarks.length
 $('#empty h3').textContent=noSaved?'هنوز کلیپی ذخیره نکرده‌اید':initial?'در حال بررسی کانال‌ها…':live?'استریمری پیدا نشد':'کلیپی پیدا نشد'
 $('#empty p').textContent=noSaved?'برای دسترسی سریع، نشان کنار کلیپ را بزنید.':initial?'اولین دریافت ممکن است چند دقیقه طول بکشد.':'بازهٔ زمانی یا عبارت جستجو را تغییر دهید.'
 $('#reset').hidden=noSaved||initial
}
function reset(){filter={};$('#search').value='';$('#range').value='24';limit=24;render()}
function fill(el,items,selected){
 el.replaceChildren(new Option('همه',''),...[...new Set(items.filter(Boolean))].sort().map(x=>new Option(x,x)))
 el.value=selected||''
}
$('#filters').onclick=()=>{
 const list=source()
 fill($('#category'),list.map(c=>c.category),filter.category)
 fill($('#channel'),list.map(c=>c.slug),filter.channel)
 $('#channelLabel').hidden=$('#activeLabel').hidden=tab==='live'
 $('#marked').checked=!!filter.marked;$('#activeOnly').checked=!!filter.only
 $('#filterBox').showModal()
}
$('#filterForm').onsubmit=e=>{
 e.preventDefault()
 filter={category:$('#category').value,channel:$('#channel').value,marked:$('#marked').checked,only:$('#activeOnly').checked}
 $('#filterBox').close();limit=24;render()
}
$('#clear').onclick=()=>{$('#filterBox').close();filter={};render()}
$('#schedule').onclick=$('#help').onclick=()=>$('#about').showModal()
$('#reset').onclick=reset
$('#more').onclick=()=>{limit+=24;render()}
$('#search').oninput=$('#range').onchange=()=>{limit=24;render()}
document.onkeydown=e=>{
 if(e.key==='/'&&!$('dialog[open]')&&e.target.tagName!=='INPUT'){e.preventDefault();$('#search').focus()}
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button')
 if(!b)return
 if(b.classList.contains('close'))b.closest('dialog').close()
 if(b.dataset.tab){tab=b.dataset.tab;scope='online';reset();if(tab==='live'&&!manual&&!gettingLive&&Date.now()-(data.liveAt||0)>60000)update(true)}
 if(b.dataset.scope){scope=b.dataset.scope;reset()}
 if(b.dataset.order){order=b.dataset.order;limit=24;render()}
 if(b.id==='undo'){filter={};render()}
 if(b.dataset.save||b.dataset.play){
   const c=source().find(x=>x.id===(b.dataset.save||b.dataset.play))
   if(c)b.dataset.save?toggle(c):play(c)
 }
})
for(const d of $$('dialog'))d.addEventListener('click',e=>{
 if(e.target!==d)return
 const r=d.getBoundingClientRect()
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()
})
const video=$('video'),modal=$('#player')
function saveButton(){
 const saved=isSaved(currentClip.id),b=$('#save')
 b.classList.toggle('booked',saved)
 b.innerHTML=icon('bookmark')
 b.setAttribute('aria-label',saved?'حذف از ذخیره‌شده‌ها':'ذخیرهٔ کلیپ')
}
$('#save').onclick=()=>toggle(currentClip)
$('#share').onclick=async()=>{
 const link=clipUrl(currentClip)
 try{await navigator.clipboard.writeText(link);toast('لینک کپی شد')}
 catch{const input=$('#shareUrl');input.hidden=false;input.value=link;input.select()}
}
let lib
function loadHls(){
 return lib??=new Promise((resolve,reject)=>{
  const s=document.createElement('script');s.src='./hls.js';s.onload=resolve;s.onerror=reject;document.head.append(s)
 })
}
let timeout
async function play(c){
 currentClip=c
 $('#clipTitle').textContent=c.title
 $('#author').textContent=c.name+' · '+num(c.views)+' بازدید · '+ago(c.created)
 $('#kick').href=clipUrl(c)
 $('#unavailable').href=clipUrl(c)
 $('#unavailable img').src=c.image
 $('#reason').hidden=$('#unavailable').hidden=$('#shareUrl').hidden=true
 video.hidden=false
 saveButton();modal.showModal()
 video.poster=c.image
 const fail=()=>{
   if(currentClip!==c||video.readyState>=2&&!video.paused&&!video.error)return
   video.hidden=true
   $('#reason').hidden=$('#unavailable').hidden=false
 }
 const start=()=>{if(currentClip===c)video.play().catch(e=>{if(e.name!=='NotAllowedError')fail()})}
 video.onerror=fail
 video.onloadeddata=()=>{clearTimeout(timeout);video.hidden=false;$('#reason').hidden=$('#unavailable').hidden=true}
 timeout=setTimeout(fail,16000)
 if(!c.video)return fail()
 if(c.video.endsWith('.mp4')){
   video.src=c.video;start();return
 }
 try{
  await loadHls()
  if(currentClip!==c)return
  if(!window.Hls.isSupported()){
   if(video.canPlayType('application/vnd.apple.mpegurl')){video.src=c.video;start();return}
   return fail()
  }
  player=new Hls({enableWorker:false})
  player.on(Hls.Events.ERROR,(_,error)=>{
    if(error.fatal){
      console.warn('HLS',error.details,error.response?.code)
      fail()
    }
  })
  player.on(Hls.Events.MANIFEST_PARSED,start)
  player.loadSource(c.video);player.attachMedia(video)
 }catch{fail()}
}
modal.onclose=()=>{
 clearTimeout(timeout);currentClip=null;player?.destroy();player=null
 video.onerror=null;video.pause();video.removeAttribute('src');video.removeAttribute('poster');video.load()
}

function refreshState(busy){
 $('#refresh').disabled=busy
 $('#refresh span').textContent=busy?'در حال بررسی…':'به‌روزرسانی دستی'
}
$('#refresh').onclick=async()=>{
 if(manual||data.busy)return
 manual=true
 refreshState(true)
 try{
   if(pages){
     ++requestNo
     clearTimeout(refreshTimer)
     const status=$('#activity')
     status.hidden=false
     status.textContent='در حال دریافت استریمرهای زنده از استریم‌فا…'
     const client=await publicFeed
     await client.scanKnown(p=>{
       status.textContent='بررسی '+num(p.done)+' از '+num(p.total)+' کانال در این مرورگر · '+num(p.added)+' کلیپ جدید'
       if(p.retryAt>Date.now())status.textContent+=' · مکث به درخواست KICK'
       else if(p.interval>250)status.textContent+=' · کاهش موقت سرعت'
     },snapshot=>{
       data=snapshot
       showLive()
       render()
       if(data.sourceError){
         $('#notice').hidden=false
         $('#notice').textContent='فهرست تازهٔ استریم‌فا دریافت نشد. بررسی با فهرست قبلی ادامه دارد.'
       }else $('#notice').hidden=true
     })
     await update()
     return
   }
   const r=await fetch('/api/refresh',{method:'POST',headers:{'X-ClipFa-Refresh':'1'}})
   if(!r.ok)throw Error()
   await update()
 }catch{
   manual=false
   refreshState(false)
   $('#activity').hidden=true
   toast('درخواست به‌روزرسانی به سرور نرسید.')
   refreshTimer=setTimeout(update,15000)
 }
}
function showLive(){
 const title=data.liveAt||data.updated?num(data.channels.length)+' استریمر زنده':'استریمرهای زنده'
 $('#online').textContent=title
 const t=data.liveAt||data.updated
 $('#liveCount').title=t?'آخرین دریافت از استریم‌فا در ساعت '+time(t)+' به وقت تهران':'استریم‌فا'
 $('#stamp').textContent=t?'فهرست زنده · '+time(t):'در انتظار استریم‌فا'
 $('#summary').textContent=num(data.registry.length)+' استریمر در فهرست دائمی · '+num(data.clips.length)+' کلیپ در آرشیو'+(data.updated?' · آخرین بررسی کلیپ‌ها '+ago(data.updated):'')
}
async function update(fresh=false){
 clearTimeout(refreshTimer)
 gettingLive=fresh
 if(fresh){
   $('#online').textContent='دریافت از استریم‌فا…'
   refreshState(true)
 }
 const seq=++requestNo
 try{
  const nextData=pages?await (await publicFeed).read(fresh):await fetch(fresh?'/api/feed?live=1':'/api/feed',{cache:'no-store'}).then(r=>{
   if(!r.ok)throw Error()
   return r.json()
  })
  if(seq!==requestNo)return
  const changed=!data.attempt || nextData.attempt!==data.attempt || data.clips.length!==nextData.clips.length||data.liveAt!==nextData.liveAt
  data=nextData
  const ids=new Set(data.clips.map(c=>c.id))
  bookmarks=bookmarks.filter(id=>ids.has(id))
  try{localStorage.setItem('clipfa.saved',JSON.stringify(bookmarks))}catch{}
  if(currentClip&&!ids.has(currentClip.id))modal.close()
  showLive()
  $('#upcoming').textContent='کلیپ‌ها · '+time(data.next)+' به وقت تهران'
  $('#next').textContent='نوبت بعدی ساعت '+time(data.next)+' به وقت تهران'
  const p=data.progress
  const status=$('#activity')
  if(data.busy){
   status.hidden=false
   status.textContent=p?'بررسی '+num(p.done)+' از '+num(p.total)+' کانال · '+num(p.added)+' کلیپ جدید':'در حال دریافت فهرست زندهٔ استریم‌فا…'
   if(p?.retryAt>Date.now())status.textContent+=' · ادامه پس از '+num(Math.ceil((p.retryAt-Date.now())/1000))+' ثانیه به درخواست KICK'
  }else{
   status.hidden=true
   if(manual){
    manual=false
    const result=data.storageError?'ذخیرهٔ اطلاعات انجام نشد.':data.failed&&data.failed===data.checked?'دریافت کلیپ‌ها ناموفق بود.':data.added?num(data.added)+(pages?' کلیپ جدید در این مرورگر پیدا شد.':' کلیپ جدید به سایت اضافه شد.'):'کلیپ جدیدی پیدا نشد.'
    toast(result)
   }
  }
  refreshState(data.busy)
  const problems=[]
  if(pages&&data.published&&Date.now()-data.published>18*3600000)problems.push('فهرست عمومی دیر به‌روز شده است. برای بررسی کانال‌های شناخته‌شده، به‌روزرسانی دستی را بزنید.')
  if(data.storageError)problems.push(pages?'ذخیرهٔ نتایج در این مرورگر انجام نشد.':'ثبت اطلاعات روی سرور انجام نشد.')
  if(data.sourceError)problems.push('فهرست جدید استریم‌فا در دسترس نیست. آخرین فهرست ذخیره‌شده نمایش داده می‌شود.')
  if(data.failed&&!data.busy)problems.push('دریافت کلیپ برای '+num(data.failed)+' کانال کامل نشد. اطلاعات قبلی حفظ شده است.')
  $('#notice').hidden=!problems.length
  $('#notice').textContent=problems.join(' ')
  if(fresh||changed||!data.busy||data.progress?.done===0)render()
 }catch(error){
  if(seq!==requestNo)return
  manual=false
  refreshState(false)
  showLive()
  console.warn('Feed update',error.message)
  $('#notice').hidden=false;$('#notice').textContent='فهرست به‌روز نشد. تلاش دوباره خودکار است.'
 }
 if(seq!==requestNo)return
 gettingLive=false
 const expires=(data.clips.at(-1)?.created||Date.now())+72*3600000
 refreshTimer=setTimeout(update,data.busy||manual?2000:Math.min(60000,Math.max(1500,Math.min(data.next||Infinity,expires)-Date.now()+1200)))
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!manual&&!gettingLive)update()})
update(true)
