// Only a service-worker action can accept a call. A URL may only open the app.
let pending
navigator.serviceWorker?.addEventListener('message', e => {
  if (e.data?.type !== 'LOVE_CALL' || e.source !== navigator.serviceWorker.controller) return
  e.ports[0]?.postMessage('received')
  pending = e.data
  window.dispatchEvent(new Event('love:call-action'))
})
export function takeAction(id,video) {
  if (pending?.id !== id || pending.video !== video || pending.expires < Date.now()) return
  const action = pending.action
  pending = null
  return action
}
export function closeAlert(id) {
  navigator.serviceWorker?.getRegistration?.().then(r=>r?.getNotifications?.({tag:'call-'+id}))
    .then(items=>items?.forEach(n=>n.close())).catch(()=>{})
}
