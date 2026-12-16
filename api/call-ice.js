import { createHmac } from 'node:crypto'

// Optional coturn REST credentials. Only the server knows TURN_SECRET.
// TURN_URLS is a comma separated list of turn: and turns: endpoints.
async function issue(method, authorization) {
  const reply = (status,iceServers=[]) => Response.json({iceServers},{
    status,headers:{'Cache-Control':'private, no-store'},
  })
  if (method !== 'POST') return reply(405)
  if (!/^Bearer \S+$/i.test(authorization || '')) return reply(401)
  const { TURN_SECRET, TURN_URLS, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY } = process.env
  const urls = TURN_URLS?.split(',').map(s=>s.trim()).filter(s=>/^turns?:[^@\s]+$/.test(s))
  if (!urls?.length || !TURN_SECRET) return reply(200)
  try {
    const headers = {authorization,apikey:VITE_SUPABASE_ANON_KEY}
    const result = await fetch(new URL('/rest/v1/rpc/get_partner_id',VITE_SUPABASE_URL),
      {method:'POST',headers,signal:AbortSignal.timeout(2500)})
    if (!result.ok || !await result.json()) return reply(403)
    const username = Math.floor(Date.now()/1000)+3600+':'+crypto.randomUUID()
    const credential = createHmac('sha1',TURN_SECRET).update(username).digest('base64')
    return reply(200,[{urls,username,credential}])
  } catch { return reply(503) }
}

export default async function handle(request,response) {
  if (request instanceof Request) return issue(request.method,request.headers.get('authorization'))
  const result = await issue(request.method,request.headers.authorization)
  response.statusCode=result.status
  result.headers.forEach((value,k)=>response.setHeader(k,value))
  response.end(await result.text())
}
