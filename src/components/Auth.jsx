import { passwordWarning } from '../lib/passwordCheck'
import { useBackLayer } from '../hooks/useBack'
import { useState } from 'react'
import { supabase } from '../lib/supabase'

import Brand from './Brand'

export default function Auth() {
  const [tab, setTab] = useState('login')
  useBackLayer(tab !== 'login', () => { if (!loading) { setTab('login'); reset() } })
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(null)
  const [consent, setConsent] = useState(false)

  function reset() { setError(null); setSuccess(null) }

  async function handleLogin(e) {
    e.preventDefault(); reset(); setLoading(true)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setError(
      error.message === 'Invalid login credentials' ? 'Неверный email или пароль. Если вы новый пользователь — перейдите на вкладку «Регистрация».' :
      error.message === 'Email not confirmed' ? 'Подтвердите email — письмо отправлено при регистрации' :
      error.message
    )
    setLoading(false)
  }

  async function handleRegister(e) {
    e.preventDefault(); reset()
    if (password !== confirm) { setError('Пароли не совпадают'); return }
    if (password.length < 10) { setError('Пароль должен быть не менее 10 символов'); return }
    setLoading(true)
    const warning = await passwordWarning(password)
    if (warning) { setLoading(false); setError(warning); return }
    const { error } = await supabase.auth.signUp({
      email, password,
      options: { emailRedirectTo: window.location.origin }
    })
    if (error) setError(error.message)
    else setSuccess('Письмо с подтверждением отправлено на ' + email + '. Проверьте почту (и папку «Спам»).')
    setLoading(false)
  }

  async function handleReset(e) {
    e.preventDefault(); reset(); setLoading(true)
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + '/?reset=true',
    })
    if (error) setError(error.message)
    else setSuccess('Письмо для сброса пароля отправлено на ' + email)
    setLoading(false)
  }

  async function handleGoogle() {
    reset()
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
        // Всегда показывать выбор Google-аккаунта, а не входить молча
        // под уже залогиненным в браузере аккаунтом.
        queryParams: { prompt: 'select_account' },
      },
    })
    if (error) setError(error.message)
  }

  const GoogleIcon = () => (
    <svg width="16" height="16" viewBox="0 0 48 48">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
    </svg>
  )

  return (
    <div className="auth-bg">
      <div className="auth-logo-wrap"><Brand/></div>
      <div className="auth-card">
        <h1 className="auth-title">
          {tab === 'reset' ? 'Восстановление' : 'Добро пожаловать'}
        </h1>
        <p className="auth-subtitle">
          {tab === 'reset' ? 'Укажите ваш email' : 'Чат, фотографии и планы для двоих'}
        </p>

        {tab !== 'reset' && (
          <div className="auth-tabs">
            <button className={`auth-tab${tab === 'login' ? ' active' : ''}`}
              onClick={() => { setTab('login'); reset() }}>Вход</button>
            <button className={`auth-tab${tab === 'register' ? ' active' : ''}`}
              onClick={() => { setTab('register'); reset() }}>Регистрация</button>
          </div>
        )}

        {error   && <div className="auth-error">{error}</div>}
        {success && <div className="auth-success">{success}</div>}

        {/* LOGIN */}
        {tab === 'login' && !success && (
          <form onSubmit={handleLogin}>
            <div className="auth-field">
              <label className="auth-label">Email</label>
              <input className="auth-input" type="email" placeholder="email@example.com"
                value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" />
            </div>
            <div className="auth-field">
              <label className="auth-label">Пароль</label>
              <input className="auth-input" type="password" placeholder="••••••••"
                value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" />
            </div>
            <button className="auth-btn" type="submit" disabled={loading}>
              {loading ? 'Входим…' : 'Войти'}
            </button>
            <div className="auth-divider">или</div>
            <button type="button" className="auth-btn-google" onClick={handleGoogle}>
              <GoogleIcon /> Войти через Google
            </button>
            <button type="button" className="auth-link" onClick={() => { setTab('reset'); reset() }}>
              Забыли пароль?
            </button>
          </form>
        )}

        {/* REGISTER */}
        {tab === 'register' && !success && (
          <form onSubmit={handleRegister}>
            <div className="auth-field">
              <label className="auth-label">Email</label>
              <input className="auth-input" type="email" placeholder="email@example.com"
                value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" />
            </div>
            <div className="auth-field">
              <label className="auth-label">Пароль</label>
              <input className="auth-input" type="password" placeholder="Минимум 10 символов"
                value={password} onChange={e => setPassword(e.target.value)} required autoComplete="new-password" />
            </div>
            <div className="auth-field">
              <label className="auth-label">Повторите пароль</label>
              <input className="auth-input" type="password" placeholder="••••••••"
                value={confirm} onChange={e => setConfirm(e.target.value)} required autoComplete="new-password" />
            </div>
            <button className="auth-btn" type="submit" disabled={loading || !consent}>
              {loading ? 'Создаём аккаунт…' : 'Создать аккаунт'}
            </button>
            <div className="auth-divider">или</div>
            <button type="button" className="auth-btn-google" onClick={handleGoogle}>
              <GoogleIcon /> Зарегистрироваться через Google
            </button>
            <label className="auth-consent">
              <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
              <span className="auth-consent-text">
                Регистрируясь, я принимаю{' '}
                <a href="/privacy.html" target="_blank" rel="noopener noreferrer">Политику конфиденциальности</a>{' '}
                и <a href="/terms.html" target="_blank" rel="noopener noreferrer">Условия использования</a>,
                и даю согласие на обработку персональных данных
              </span>
            </label>
          </form>
        )}

        {/* RESET */}
        {tab === 'reset' && !success && (
          <form onSubmit={handleReset}>
            <div className="auth-field">
              <label className="auth-label">Email</label>
              <input className="auth-input" type="email" placeholder="email@example.com"
                value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" />
            </div>
            <button className="auth-btn" type="submit" disabled={loading}>
              {loading ? 'Отправляем…' : 'Отправить письмо'}
            </button>
            <button type="button" className="auth-link" onClick={() => { setTab('login'); reset() }}>
              Вернуться ко входу
            </button>
          </form>
        )}
      </div>
    </div>
  )
}


export function ResetPassword({onDone}) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  async function submit(event) {
    event.preventDefault()
    if (saving) return
    if (password !== confirm) return setError('Пароли не совпадают')
    if (password.length < 10) return setError('Нужно не менее 10 символов')
    setSaving(true)
    try {
      const warning = await passwordWarning(password)
      if (warning) return setError(warning)
      const {error} = await supabase.auth.updateUser({password})
      if (error) throw error
      history.replaceState(history.state, '', location.pathname)
      onDone()
    } catch {
      setError('Не удалось изменить пароль. Проверьте соединение или запросите новую ссылку.')
    } finally { setSaving(false) }
  }
  return <div className="auth-bg">
    <div className="auth-logo-wrap"><Brand/></div>
    <form className="auth-card" onSubmit={submit}>
      <h1 className="auth-title">Новый пароль</h1>
      <p className="auth-subtitle">Придумайте пароль из 10 или более символов.</p>
      {error && <p role="alert">{error}</p>}
      <label className="auth-field">Пароль<input className="auth-input" type="password" autoComplete="new-password" value={password}
        required onChange={e=>setPassword(e.target.value)}/></label>
      <label className="auth-field">Повторите пароль<input className="auth-input" type="password" autoComplete="new-password"
        value={confirm} required onChange={e=>setConfirm(e.target.value)}/></label>
      <button className="auth-btn" disabled={saving}>Сохранить пароль</button>
      <button type="button" className="auth-link" disabled={saving}
        onClick={()=>supabase.auth.signOut({scope:'local'})}>Вернуться ко входу</button>
    </form>
  </div>
}
