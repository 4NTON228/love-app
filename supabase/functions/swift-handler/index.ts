// Retired duplicate of daily-reminders. The dedicated scheduler owns delivery.
Deno.serve(() => new Response(null, { status: 410, headers: { 'Cache-Control': 'no-store' } }))
