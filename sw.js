self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(clients.claim()));
self.addEventListener('push',e=>e.waitUntil((async()=>{
  let lang='ru';
  try{const r=await (await caches.open('ad')).match(new URL('lang-pref',self.location.href).href);if(r)lang=await r.text()}catch(_){}
  await self.registration.showNotification('AFTERDARK',{
    body:lang==='uk'?'Як ти сьогодні? Загляни на хвилину.':'Как ты сегодня? Загляни на минуту.',
    tag:'afterdark-evening'});
})()));
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{for(const c of l){if('focus' in c)return c.focus()}return clients.openWindow('./')}))});
