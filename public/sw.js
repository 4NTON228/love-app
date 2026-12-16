self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', () => self.clients.claim())

self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : { title: 'Love App', body: 'Новое сообщение' }

  const call = data.title === 'Love App · Звонок' && data.body?.kind === 'call' &&
    /^[a-f0-9-]{36}$/.test(data.body.id) && Number.isFinite(data.body.expires) ? data.body : null
  if (call) {
    const active = Date.now() < call.expires
    event.waitUntil(self.registration.showNotification(
      active ? (call.video ? 'Входящий видеозвонок' : 'Входящий аудиозвонок') : 'Пропущенный звонок', {
        tag:'call-'+call.id, icon:'/love-192.png', badge:'/love-192.png',
        body:active ? 'Нажмите, чтобы открыть вызов' : 'Открыть чат',
        vibrate:[350,150,350,150,350], requireInteraction:active,
        data:active ? {call} : {}, actions:active ? [
          {action:'answer',title:'Ответить'}, {action:'decline',title:'Отклонить'},
        ] : [],
      }))
    return
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/love-192.png',
      badge: '/love-192.png',
      vibrate: [200, 100, 200],
      // Уникальный тег, чтобы уведомления разного типа (сообщение/момент/план)
      // не затирали друг друга, а показывались отдельно.
      tag: data.tag || ('love-' + Date.now()),
      renotify: true,
      data: { url: data.url || '/?tab=chat' }
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()

  const call = event.notification.data?.call
  if (call && call.expires > Date.now()) {
    const action = event.action
    event.waitUntil((async () => {
      const windows = await clients.matchAll({type:'window'})
      const existing = windows.find(c=>new URL(c.url).pathname==='/')
      const client = existing ? await existing.focus() : await clients.openWindow('/?tab=chat')
      // A cold start may resolve openWindow before the app bundle is listening.
      if (!client) return
      for (let attempt=0;attempt<15 && Date.now()<call.expires;attempt++) {
        const channel=new MessageChannel()
        const delivered=new Promise(resolve=>{
          const timer=setTimeout(()=>resolve(false),400)
          channel.port1.onmessage=()=>{clearTimeout(timer);resolve(true)}
        })
        client.postMessage({type:'LOVE_CALL',id:call.id,video:call.video,expires:call.expires,action},[channel.port2])
        const done=await delivered
        channel.port1.close()
        if (done) break
      }
    })())
    return
  }
  const target = new URL(event.notification.data?.url || '/?tab=chat', self.location.origin)
  const urlToOpen = target.origin === self.location.origin ? target.href : '/?tab=chat'

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Если приложение уже открыто — фокусируем и переключаем на чат
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({ type: 'OPEN_CHAT' })
          return client.focus()
        }
      }
      // Иначе открываем новое окно
      return clients.openWindow(urlToOpen)
    })
  )
})

// Offline page is bundled with the worker. Never cache API responses or private media.
self.addEventListener('fetch', event => {
  const request = event.request
  if (request.mode !== 'navigate' || request.method !== 'GET' ||
      new URL(request.url).origin !== self.location.origin) return
  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
    <html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Love App · Без сети</title>
    <style>
      body{margin:0;min-height:100dvh;display:grid;place-items:center;background:radial-gradient(ellipse at top,#823351,#180910);color:#fff;font:16px/1.5 system-ui}
      main{max-width:23em;text-align:center;padding:24px}h1{font:36px Georgia}p{color:#fce0e7}
      article{background:#ffffff12;border:1px solid #ffffff36;border-radius:26px;padding:20px;margin-block:30px}
      button{border:0;border-radius:40px;padding:14px 22px;background:#ffe4eb;color:#741636;font:inherit}
      article button{background:transparent;color:#ffe4eb;text-decoration:underline}
    </style>
    <main>
      <h1>Love App</h1><p>Нет сети. Переписка откроется после подключения.</p>
      <article><b>Вопрос для двоих</b><p id="question" aria-live="polite">Какой наш день тебе хочется прожить ещё раз?</p>
      <button id="next">Ещё вопрос</button></article>
      <button id="retry">Подключиться</button>
    </main>
    <script>
      const ideas = ['Какая песня напоминает тебе о нас?', 'Куда поедем, если завтра свободный день?', 'Что мне сделать, чтобы тебе сегодня стало легче?', 'Какой наш день тебе хочется прожить ещё раз?']
      let i = 0
      document.getElementById('next').onclick = () => { document.getElementById('question').textContent = ideas[i++ % ideas.length] }
      document.getElementById('retry').onclick = () => location.reload()
      addEventListener('online', () => location.reload())
    </script></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })))
})
