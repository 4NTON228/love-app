// Retired advisor. The current client has no advisor interface or consent
// flow. Do not inspect the request, query profiles or contact any provider.
Deno.serve(() => new Response(null, { status: 410, headers: { 'Cache-Control': 'no-store' } }))
