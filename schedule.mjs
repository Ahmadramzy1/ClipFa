const localClock=new Intl.DateTimeFormat('en-GB',{
  timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
})
export const slots=['00:00','16:00','16:30','17:00','23:00','23:30']
// Half-hour boundaries in Tehran are also half-hour boundaries in UTC.
// Compare wall-clock labels in Asia/Tehran independent of the server timezone.
export function nextRun(now){
  const step=30*60000
  let candidate=(Math.floor(now/step)+1)*step
  while(!slots.includes(localClock.format(candidate)))candidate+=step
  return candidate
}

export function scheduler(start,run){
  let next=nextRun(start),busy=false,queued=false
  async function launch(){
    busy=true
    try{await run()}
    finally{
      busy=false
      if(queued){queued=false;void launch()}
    }
  }
  return {
    get next(){return next},
    get busy(){return busy},
    manual(){
      if(busy)return false
      void launch()
      return true
    },
    tick(now){
      if(now<next)return
      next=nextRun(now)
      if(busy)queued=true
      else void launch()
    }
  }
}
