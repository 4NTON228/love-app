// SHA-1 is the lookup format required by Pwned Passwords, never a stored verifier.
export async function passwordWarning(password) {
  try {
    const bytes = await crypto.subtle.digest('SHA-1',new TextEncoder().encode(password))
    const hash = Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase()
    const response = await fetch('/api/password-range',{
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({prefix:hash.slice(0,5)}), credentials:'omit', cache:'no-store',
      signal:AbortSignal.timeout(10000)
    })
    if (!response.ok) throw new Error()
    const lines = (await response.text()).trim().toUpperCase().split(/\r?\n/)
    if (!lines.every(line=>/^[0-9A-F]{35}:\d+$/.test(line))) throw new Error()
    return lines.some(line=>line.slice(0,35)===hash.slice(5) && Number(line.slice(36))>0)
      ? 'Этот пароль встречался в утечках. Выберите другой, уникальный пароль.' : ''
  } catch {
    return 'Не удалось проверить пароль по базе утечек. Повторите попытку чуть позже.'
  }
}
