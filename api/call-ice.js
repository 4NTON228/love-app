import { createHmac, randomUUID } from 'node:crypto'

const ttl = 3600
// These are server-only variables. Never put the TURN key in a VITE_ variable.
async function cloudflare(id, token) {
  const response = await fetch('https://rtc.live.cloudflare.com/v1/turn/keys/' +
    encodeURIComponent(id) + '/credentials/generate-ice-servers', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(4500),
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({ttl}),
  })
  if (!response.ok) return []
  const {iceServers}=await response.json()
  return iceServers.flatMap(({urls,username,credential})=>{
    if (!username || !credential) return []
    // Keep UDP, TCP and TLS (including 443). Port 53 is blocked by browsers.
    const allowed=[].concat(urls).filter(url=>
      /^turns?:turn\.cloudflare\.com:(?:80|443|3478|5349)(?:\?transport=(?:udp|tcp))?$/i.test(url))
    return allowed.length ? [{urls:allowed,username,credential}] : []
  })
}

async function issue(method, authorization) {
  const reply=(status,iceServers=[],code)=>Response.json({iceServers,code},{
    status,headers:{'Cache-Control':'private, no-store'},
  })
  if (method!=='POST') return reply(405)
  if (!/^Bearer \S+$/i.test(authorization || '')) return reply(401)
  const { TURN_SECRET, TURN_URLS, TURN_KEY_ID, TURN_KEY_API_TOKEN,
    VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY }=process.env
  const urls=TURN_URLS?.split(',').map(s=>s.trim()).filter(s=>/^turns?:[^@\s]+$/.test(s))
  const own=urls?.length && TURN_SECRET
  const managed=TURN_KEY_ID && TURN_KEY_API_TOKEN
  if (!own && !managed) return reply(200,[],'not_configured')
  try {
    const headers={authorization,apikey:VITE_SUPABASE_ANON_KEY,'Content-Type':'application/json'}
    const result=await fetch(new URL('/rest/v1/rpc/get_partner_id',VITE_SUPABASE_URL),
      {method:'POST',headers,body:'{}',redirect:'error',signal:AbortSignal.timeout(2500)})
    if (!result.ok || !await result.json()) return reply(403,[],'pair_required')
    const servers=managed ? await cloudflare(TURN_KEY_ID,TURN_KEY_API_TOKEN).catch(()=>[]) : []
    if (own) {
      const username=Math.floor(Date.now()/1000)+ttl+':'+randomUUID()
      const credential=createHmac('sha1',TURN_SECRET).update(username).digest('base64')
      servers.push({urls,username,credential})
    }
    return servers.length ? reply(200,servers) : reply(503,[],'provider_failed')
  } catch { return reply(503,[],'unavailable') }
}

export default async function handle(request,response) {
  if (request instanceof Request) return issue(request.method,request.headers.get('authorization'))
  const result=await issue(request.method,request.headers.authorization)
  response.statusCode=result.status
  result.headers.forEach((value,k)=>response.setHeader(k,value))
  response.end(await result.text())
}
