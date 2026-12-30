// Static assets only. Never cache authenticated API requests or financial data.
const CACHE="cw-shell-v2";
const ROOT="/reporte/";
const SHELL=[ROOT,ROOT+"canuto-icon.svg",ROOT+"cw-private.js?v=2",ROOT+"canuto-wings-fotos.js?v=1",ROOT+"canuto-xlsx-0.20.3-mini.js",ROOT+"canuto.webmanifest"];
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE).then(async c=>{await Promise.all(SHELL.map(async url=>{try{const response=await fetch(url,{cache:"no-store"});if(response.ok&&(url!==ROOT||(await response.clone().text()).includes("cw-private.js?v=2")))await c.put(url,response);}catch{}}));self.skipWaiting();})));
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("cw-shell-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
 const req=event.request,url=new URL(req.url);
 if(req.method!=="GET"||url.origin!==self.location.origin||!url.pathname.startsWith(ROOT))return;
 if(req.mode==="navigate"&&(url.pathname===ROOT||url.pathname===ROOT+"index.html")){
  event.respondWith(fetch(req,{cache:"no-store"}).then(async r=>{if(r.ok&&(await r.clone().text()).includes("cw-private.js?v=2")){const c=await caches.open(CACHE);await c.put(ROOT,r.clone());}return r;}).catch(()=>caches.match(ROOT)));return;
 }
 if(!SHELL.includes(url.pathname+url.search))return;
 event.respondWith(fetch(req).then(async r=>{if(r.ok){const c=await caches.open(CACHE);await c.put(req,r.clone());}return r;}).catch(()=>caches.match(req)));
});
