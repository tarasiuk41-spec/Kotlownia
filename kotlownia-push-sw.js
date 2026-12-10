const notices={
  'stock-10':'Niski poziom ekogroszku · 10 kg',
  'stock-5':'Uzupełnij ekogroszek · 5 kg',
  'stock-test':'Kotłownia · test powiadomień'
};
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
  let payload;
  try {payload=event.data?.json();}catch{return;}
  if(!Object.hasOwn(notices,payload?.kind)||typeof payload.body!=='string'||!Number.isSafeInteger(payload.time))return;
  event.waitUntil(self.registration.showNotification(notices[payload.kind],{
    body:payload.body.slice(0,200),tag:payload.kind+'-'+payload.time,
    icon:new URL('./lew-192.png',self.registration.scope).href,
    data:{stock:true}
  }));
});
self.addEventListener('notificationclick',event=>{
  if(!event.notification.data?.stock)return;
  event.notification.close();
  event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(windows=>{
    const existing=windows.find(window=>window.url.startsWith(self.registration.scope));
    return existing?existing.focus():self.clients.openWindow(self.registration.scope);
  }));
});
