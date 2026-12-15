// Compatibility route for older clients. Keep the user's session on the
// server-to-server request so send-notification checks the recipient.
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
}

function failure(status, error) {
  return new Response(JSON.stringify({ error }), { status, headers })
}

async function forward(request) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (request.method !== 'POST') return failure(405, 'Method not allowed')
  const authorization = request.headers.get('authorization')
  if (!/^Bearer \S+$/i.test(authorization || '')) return failure(401, 'Unauthorized')
  const input = await request.json().catch(() => null)
  if (!input?.recipientId) return failure(400, 'recipientId is required')
  const base = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  if (!base) return failure(503, 'Notifications not configured')
  try {
    const { title, body, recipientId } = input
    const upstream = await fetch(new URL('/functions/v1/send-notification', base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authorization },
      body: JSON.stringify({ title, body, recipientId }),
      redirect: 'error',
    })
    return new Response(upstream.body, { status: upstream.status, headers })
  } catch {
    return failure(502, 'Notification service unavailable')
  }
}

// Netlify uses Web Request/Response. Vercel also supplies Node request/response pairs.
export default async function sendPush(req, res) {
  if (req instanceof Request) return forward(req)
  const body = req.method === 'POST' ? req.body : undefined
  const result = await forward(new Request('https://localhost/api/send-push', {
    method: req.method,
    headers: { authorization: req.headers.authorization || '' },
    body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body),
  }))
  res.statusCode = result.status
  result.headers.forEach((value, key) => res.setHeader(key, value))
  res.end(await result.text())
}
