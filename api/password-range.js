// Fixed upstream and a five-hex prefix only. Neither the password nor its
// full digest leaves the browser during this check. Do not log request bodies.
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store')
  if (req.method !== 'POST') return res.status(405).end()
  const prefix = req.body?.prefix
  if (typeof prefix !== 'string' || !/^[0-9A-F]{5}$/.test(prefix)) return res.status(400).end()
  try {
    const response = await fetch('https://api.pwnedpasswords.com/range/'+prefix,{
      headers:{'Add-Padding':'true','User-Agent':'LoveApp-PasswordCheck'},
      signal:AbortSignal.timeout(6000), redirect:'error'
    })
    if (!response.ok) throw new Error('Range unavailable')
    const body = await response.text()
    if (!/^[0-9A-F]{35}:\d+/i.test(body)) throw new Error('Malformed response')
    res.setHeader('Content-Type','text/plain; charset=utf-8')
    return res.status(200).end(body)
  } catch { return res.status(503).end() }
}
