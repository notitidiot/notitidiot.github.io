// 後片づけ用。少しのあいだ頒布レジをいちばん上（/）に置いていたときの、オフライン用の仕組みを外す。
// いちばん上の Service Worker は下にある全部のアプリにかぶさるので、もう置かない（頒布レジは /hanpu/ に自分の sw.js がある）。
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.delete('dr-43a477d6800a').then(() => self.registration.unregister())));
