/* Lets Resibo open without signal, and shows its reminders. It keeps the app's own files, never your entries. */
const BOX='resibo-2';
const LIB='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js';
const FONT='https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300..800&display=swap';
const FILES=['./','config.js','manifest.webmanifest','icon-180.png','icon-512.png'];
const HOME=new URL('./',self.location).href;

self.addEventListener('install',e=>{
  self.skipWaiting();
  e.waitUntil((async()=>{
    const box=await caches.open(BOX);
    await box.addAll(FILES.map(f=>new Request(f,{cache:'reload'})));
    await box.add(new Request(LIB,{mode:'cors'}));
    /* the lettering is nice to have, so a problem here doesn't stop the rest */
    try{
      const css=await fetch(FONT);if(!css.ok)return;
      await box.put(FONT,css.clone());
      await Promise.allSettled([...(await css.text()).matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map(m=>box.add(new Request(m[1],{mode:'cors'}))));
    }catch{}
  })());
});
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const k of await caches.keys())if(k.startsWith('resibo-')&&k!==BOX)await caches.delete(k);
  await self.clients.claim();
})()));

/* the newest version when there's signal, the kept one when there isn't or it takes over 4 seconds */
async function newest(req,key){
  const box=await caches.open(BOX),old=await box.match(key);
  const net=fetch(req).then(async r=>{if(r.ok&&!r.redirected)await box.put(key,r.clone());else if(old&&!r.ok)return old.clone();return r});
  if(!old)return net;
  net.catch(()=>{});
  return Promise.race([net.catch(()=>old),new Promise(ok=>setTimeout(()=>ok(old),4000))]);
}
self.addEventListener('fetch',e=>{
  const req=e.request,u=new URL(req.url);if(req.method!=='GET')return;
  if(req.mode==='navigate'&&(u.origin+u.pathname===HOME||u.origin+u.pathname===HOME+'index.html'))return e.respondWith(newest(req,HOME));
  if(u.origin===self.location.origin&&FILES.includes(u.href.slice(HOME.length)))return e.respondWith(newest(req,u.href));
  if(u.href===LIB||u.href===FONT||u.host==='fonts.gstatic.com')e.respondWith(caches.match(u.href,{ignoreVary:true}).then(r=>r||fetch(req)));
});

self.addEventListener('push',e=>{
  let m={};try{m=e.data.json()}catch{}
  e.waitUntil(self.registration.showNotification(m.title||'Resibo',{body:m.body||'Open Resibo to see your reminders.',icon:'icon-512.png',tag:'resibo-daily'}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>l.length?l[0].focus():self.clients.openWindow('./')));
});
