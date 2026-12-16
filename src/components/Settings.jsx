import { useBackLayer } from '../hooks/useBack'
import { exportBackup, restoreBackup, forgetIdentity, generateIdentityKeys, getIdentity, saveIdentityKeys, fingerprint } from '../lib/crypto'
import { useState, useRef, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { subscribeToPush } from '../lib/push'
import { validateImageFile, toast } from '../lib/helpers'
import './Settings.css'
import QRCode from 'qrcode'

const notifPermission = () =>
  typeof Notification !== 'undefined' ? Notification.permission : 'default'

/* ── Small SVG icons for settings rows ── */
function IcoUser() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="4"/>
      <path d="M4 20c0-4.4 3.6-8 8-8s8 3.6 8 8"/>
    </svg>
  )
}
function IcoBirthday() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="9" width="18" height="12" rx="2"/>
      <path d="M3 14h18"/>
      <path d="M8 9V7c0-1.1.9-2 2-2s2 .9 2 2v2"/>
      <path d="M14 9V7c0-1.1.9-2 2-2s2 .9 2 2v2"/>
    </svg>
  )
}
function IcoCamera() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/>
      <circle cx="12" cy="13" r="4"/>
    </svg>
  )
}
function IcoSpinner() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4"/>
    </svg>
  )
}
function IcoBell() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/>
      <path d="M13.73 21a2 2 0 01-3.46 0"/>
    </svg>
  )
}
function IcoPersonFill() {
  return (
    <svg viewBox="0 0 40 40" width="44" height="44" fill="none">
      <circle cx="20" cy="16" r="8" fill="rgba(239,239,243,0.7)"/>
      <path d="M4 38c0-8.8 7.2-16 16-16s16 7.2 16 16" fill="rgba(239,239,243,0.5)"/>
    </svg>
  )
}

/* ── Partner Invite Section ── */
function PartnerSection({ profile }) {
  const [qrUrl, setQrUrl] = useState(null)
  const [showQR, setShowQR] = useState(false)
  useBackLayer(showQR, () => setShowQR(false))
  const [copied, setCopied] = useState(false)
  const [partnerProfile, setPartnerProfile] = useState(null)
  const [inviteCode, setInviteCode] = useState(profile?.invite_code || null)

  // Резервная генерация invite_code (обычно код уже создан триггером БД).
  // Нижний регистр обязателен — все RPC ищут код через lower().
  useEffect(() => {
    if (!profile?.invite_code && profile?.id) {
      const code = Math.random().toString(36).slice(2, 10).toLowerCase()
      supabase.from('profiles').update({ invite_code: code }).eq('id', profile.id)
        .then(({ error }) => { if (!error) setInviteCode(code) })
    }
  }, [profile?.id, profile?.invite_code])

  const inviteLink = inviteCode
    ? `${window.location.origin}/?invite=${inviteCode}`
    : null

  useEffect(() => {
    if (profile?.partner_id) {
      supabase.from('profiles').select('name, avatar_url').eq('id', profile.partner_id).single()
        .then(({ data }) => setPartnerProfile(data))
    }
  }, [profile?.partner_id])

  useEffect(() => {
    if (inviteLink && showQR) {
      QRCode.toDataURL(inviteLink, {
        width: 200, margin: 4,
        color: { dark: '#111114', light: '#FFFFFF' },
      }).then(setQrUrl)
    }
  }, [inviteLink, showQR])

  async function copy() {
    try { await navigator.clipboard.writeText(inviteLink) }
    catch { toast.error('Скопируй ссылку вручную'); return }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="settings-section">
      <div className="settings-section-title">Партнёр</div>

      {profile?.partner_id ? (
        /* Партнёр подключён */
        <div style={{ padding: '12px 0 4px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{
              width: 44, height: 44, borderRadius: '50%', overflow: 'hidden',
              background: 'var(--surface-2)', flexShrink: 0,
            }}>
              {partnerProfile?.avatar_url
                ? <img src={partnerProfile?.avatar_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18 }}>
                    <svg viewBox="0 0 40 40" width="22" height="22" fill="none"><circle cx="20" cy="15" r="7" fill="#f4f4f4" opacity="0.6"/><path d="M4 38c0-8.8 7.2-16 16-16s16 7.2 16 16" fill="#f4f4f4" opacity="0.4"/></svg>
                  </div>
              }
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--text)' }}>{partnerProfile?.name || 'Партнёр'}</div>
              <div style={{ fontSize: 12, color: 'var(--ink)' }}>Подключён</div>
            </div>
          </div>
        </div>
      ) : (
        /* Партнёр не подключён */
        <div style={{ paddingTop: 8 }}>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14, lineHeight: 1.5 }}>
            Партнёр ещё не подключён. Поделись ссылкой или QR-кодом.
          </p>

          <div style={{
            background: 'var(--surface, #fff)', borderRadius: 10, padding: '10px 12px',
            fontSize: 12, color: 'var(--text-muted)', marginBottom: 12, wordBreak: 'break-all',
            border: '0.5px solid var(--border, rgba(0,0,0,0.08))',
          }}>
            {inviteLink}
          </div>

          <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
            <button disabled={!inviteLink} onClick={copy} style={{
              flex: 1, padding: '10px 0', borderRadius: 10,
              border: '0.5px solid rgba(210,212,219,0.25)',
              background: copied ? 'rgba(210,212,219,0.07)' : 'transparent',
              color: 'var(--ink)', fontSize: 13, fontWeight: 500, cursor: 'pointer',
            }}>
              {copied ? '✓ Скопировано' : 'Скопировать'}
            </button>
            <button disabled={!inviteLink} onClick={() => setShowQR(v => !v)} style={{
              flex: 1, padding: '10px 0', borderRadius: 10,
              border: '0.5px solid rgba(210,212,219,0.25)',
              background: showQR ? 'rgba(210,212,219,0.07)' : 'transparent',
              color: 'var(--ink)', fontSize: 13, fontWeight: 500, cursor: 'pointer',
            }}>
              QR-код
            </button>
            {inviteLink && navigator.share && (
              <button onClick={() => navigator.share({ title: 'Love App', url: inviteLink }).catch(() => {})} style={{
                flex: 1, padding: '10px 0', borderRadius: 10,
                border: 'none', background: 'var(--surface-2)',
                color: 'white', fontSize: 13, fontWeight: 500, cursor: 'pointer',
              }}>
                Поделиться
              </button>
            )}
          </div>

          {showQR && qrUrl && (
            <div style={{ textAlign: 'center', padding: '12px 0' }}>
              <img src={qrUrl} alt="QR" onLoad={e => e.currentTarget.scrollIntoView({ block: 'nearest' })} style={{ width: 160, height: 160, borderRadius: 12 }} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function Settings({ session, profile, onProfileUpdate }) {
  const [name, setName] = useState(profile?.name || '')
  const [birthday, setBirthday] = useState(profile?.birthday || '')
  const [coupleStart, setCoupleStart] = useState(profile?.couple_start_date || '')
  // Overwrite initial value with shared couples-table date once loaded
  useEffect(() => {
    if (!profile?.partner_id) return
    supabase
      .from('couples')
      .select('couple_start_date')
      .or(`user_a.eq.${session.user.id},user_b.eq.${session.user.id}`)
      .eq('status', 'active')
      .maybeSingle()
      .then(({ data }) => { if (data?.couple_start_date) setCoupleStart(data.couple_start_date) })
  }, [session.user.id, profile?.partner_id])
  const [saving, setSaving] = useState(false)
  const [savingAvatar, setSavingAvatar] = useState(false)
  const [saved, setSaved] = useState(false)
  const [avatarPreview, setAvatarPreview] = useState(profile?.avatar_url || null)
  const preference = 'love.push.' + session.user.id
  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushLoading, setPushLoading] = useState(false)
  const fileRef = useRef(null)

  useEffect(() => {
    let mounted = true
    if (notifPermission() === 'granted' && localStorage.getItem(preference) !== 'off' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(reg => reg.pushManager?.getSubscription()).then(sub => {
        if (mounted) setPushEnabled(Boolean(sub))
      }).catch(() => {})
    }
    return () => { mounted = false }
  }, [preference])

  async function togglePush() {
    if (pushLoading) return
    setPushLoading(true)
    try {
      if (pushEnabled) {
        // Отписаться
        localStorage.setItem(preference, 'off')
        const reg = await navigator.serviceWorker.ready
        const sub = await reg.pushManager.getSubscription()
        if (sub) {
          await sub.unsubscribe()
          await supabase.from('push_subscriptions').delete().eq('user_id', session.user.id)
        }
        setPushEnabled(false)
      } else {
        // Подписаться
        const result = await subscribeToPush(session.user.id)
        if (result) {
          localStorage.setItem(preference, 'on')
          setPushEnabled(true)
        }
        else if (notifPermission() === 'denied') toast.error('Уведомления заблокированы — разреши их в настройках браузера')
        else toast.error('Не удалось включить уведомления. На iPhone откройте приложение с экрана «Домой».')
      }
    } catch { toast.error('Не удалось изменить настройку уведомлений.') }
    setPushLoading(false)
  }

  async function handleAvatarChange(e) {
    const file = e.target.files[0]
    if (!file) return
    const fileErr = validateImageFile(file)
    if (fileErr) { toast.error(fileErr); return }
    setSavingAvatar(true)
    try {
      const ext = file.type.split('/')[1] || 'jpg'
      const path = `avatars/${session.user.id}.${ext}`
      const { error: upErr } = await supabase.storage.from('photos').upload(path, file, { upsert: true })
      if (upErr) throw upErr
      const { data } = supabase.storage.from('photos').getPublicUrl(path)
      const url = data.publicUrl + '?t=' + Date.now()
      await supabase.from('profiles').update({ avatar_url: url }).eq('id', session.user.id)
      setAvatarPreview(url)
      onProfileUpdate?.()
      toast.success('Фото обновлено')
    } catch (err) {
      toast.error('Не удалось загрузить фото')
      console.error(err)
    }
    setSavingAvatar(false)
  }

  async function saveProfile() {
    if (!name.trim()) { toast.error('Введи своё имя'); return }
    setSaving(true)

    if (profile?.partner_id) {
      // Paired: update name+birthday on profiles; couple_start_date goes to the shared
      // couples row so both partners always see the same value.
      const [profRes, dateRes] = await Promise.all([
        supabase.from('profiles').update({ name: name.trim(), birthday: birthday || null }).eq('id', session.user.id),
        supabase.rpc('set_couple_start_date', { p_date: coupleStart || null }),
      ])
      if (profRes.error || dateRes.error) {
        toast.error('Не удалось сохранить профиль')
      } else {
        onProfileUpdate?.()
        setSaved(true)
        setTimeout(() => setSaved(false), 2000)
      }
    } else {
      // Not yet paired: no couples row — save everything including date to own profile
      const { error } = await supabase.from('profiles').update({
        name: name.trim(),
        birthday: birthday || null,
        couple_start_date: coupleStart || null,
      }).eq('id', session.user.id)
      if (error) {
        toast.error('Не удалось сохранить профиль')
      } else {
        onProfileUpdate?.()
        setSaved(true)
        setTimeout(() => setSaved(false), 2000)
      }
    }

    setSaving(false)
  }

  async function handleLogout() {
    await supabase.auth.signOut()
  }

  async function handleDeleteAccount() {
    const confirmed = window.confirm(
      'Удалить аккаунт?\n\nВсе ваши данные будут удалены безвозвратно. Это действие нельзя отменить.'
    )
    if (!confirmed) return
    const confirmed2 = window.confirm('Вы уверены? Восстановить данные будет невозможно.')
    if (!confirmed2) return

    try {
      // Вызываем серверную функцию — она удаляет все данные и auth-пользователя
      const { error } = await supabase.rpc('delete_user_account')
      if (error) throw error
      // Очищаем localStorage
      forgetIdentity(session.user.id)
      localStorage.removeItem(preference)
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('love.saved.' + session.user.id + '.')) localStorage.removeItem(k)
      }
      for (const k of Object.keys(sessionStorage)) {
        if (k.startsWith('love.draft.' + session.user.id + '.')) sessionStorage.removeItem(k)
      }
      localStorage.removeItem('ob_done_' + session.user.id)
      localStorage.removeItem('pendingInvite')
      await supabase.auth.signOut()
    } catch (err) {
      alert('Ошибка при удалении: ' + (err.message || JSON.stringify(err)))
    }
  }

  const myName = profile?.name || 'Пользователь'

  return (
    <>
      <div className="settings-wrap">
        <header className="page-head"><h1>Профиль</h1></header>
        <div className="settings-header">
          <div className="settings-av-ring">
            <div className="settings-av-gap">
              <div className="settings-avatar-wrap">
                <div className="settings-avatar">
                  {avatarPreview
                    ? <img src={avatarPreview} alt={myName} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
                    : <IcoPersonFill />
                  }
                </div>
                <button className="settings-avatar-btn" aria-label="Выбрать аватар" onClick={() => fileRef.current?.click()} disabled={savingAvatar}>
                  {savingAvatar ? <IcoSpinner /> : <IcoCamera />}
                </button>
                <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleAvatarChange} />
              </div>
            </div>
          </div>
          <div className="profile-name"><strong>{myName}</strong>
            <button onClick={() => fileRef.current?.click()} disabled={savingAvatar}>Изменить фото</button>
          </div>
        </div>

        {/* Profile */}
        <div className="settings-section">
          <div className="settings-section-title">Личные данные</div>
          <div className="settings-row">
            <span className="settings-row-icon" style={{ color: 'var(--ink)' }}><IcoUser /></span>
            <span className="settings-row-label">Имя</span>
            <input
              className="settings-input"
              aria-label="Имя" placeholder="Твоё имя"
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </div>
          <div className="settings-row">
            <span className="settings-row-icon" style={{ color: 'var(--ink)' }}><IcoBirthday /></span>
            <span className="settings-row-label">День рождения</span>
            <input
              className="settings-input"
              type="date"
              aria-label="День рождения" value={birthday}
              onChange={e => setBirthday(e.target.value)}
              style={{ width: '120px' }}
            />
          </div>
          <div className="settings-row">
            <span className="settings-row-icon" style={{ color: 'var(--ink)' }}>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/>
              </svg>
            </span>
            <span className="settings-row-label">Вместе с</span>
            <input
              className="settings-input"
              type="date"
              aria-label="Вместе с" value={coupleStart}
              onChange={e => setCoupleStart(e.target.value)}
              max={new Date().toISOString().slice(0, 10)}
              style={{ width: '120px' }}
            />
          </div>
        </div>
        <button className="settings-save-btn" onClick={saveProfile} disabled={saving}>
          {saved ? 'Сохранено!' : saving ? 'Сохраняем...' : 'Сохранить профиль'}
        </button>

        <PartnerSection profile={profile} />

        {/* Notifications */}
        <div className="settings-section">
          <div className="settings-section-title">Уведомления</div>
          <div className="settings-row">
            <span className="settings-row-icon"><IcoBell /></span>
            <span className="settings-row-label">Пуш-уведомления</span>
            <button
              className={`settings-toggle${pushEnabled ? '' : ' off'}`}
              role="switch" aria-label="Пуш-уведомления" aria-checked={pushEnabled}
              onClick={togglePush}
              disabled={pushLoading}
              style={{ opacity: pushLoading ? 0.6 : 1 }}
            >
              <div className="settings-toggle-thumb" />
            </button>
          </div>
        </div>

        <ChatBackup uid={session.user.id} pid={profile?.partner_id} />

        {/* Logout */}
        <button className="settings-logout-btn" onClick={handleLogout}>
          Выйти из аккаунта
        </button>

        {/* Danger zone — separated so delete isn't tapped by accident */}
        <details className="settings-danger">
          <summary>Удаление аккаунта</summary>
          <button className="settings-delete-btn" onClick={handleDeleteAccount}>
            Удалить аккаунт навсегда
          </button>
          <div className="settings-danger-hint">Действие необратимо · потребуется подтверждение</div>
        </details>
      </div>
    </>
  )
}

function ChatBackup({ uid, pid }) {
  const [password, setPassword] = useState('')
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  async function transfer(action) {
    if (busy) return
    setBusy(true)
    setNote('')
    try {
      const { data, error } = await supabase.from('profiles').select('public_key').eq('id', uid).single()
      if (error) throw error
      if (!data.public_key) return setNote('Сначала откройте чат и дождитесь создания ключа.')
      const registered = JSON.parse(data.public_key)
      if (action === 'restore') {
        if (!file || file.size > 1024 * 1024) return setNote('Выберите файл копии до 1 МБ.')
        await restoreBackup(uid, registered, password, await file.text())
        setNote('Ключ восстановлен. Откройте чат.')
      } else if (action === 'reset') {
        const pair = getIdentity(uid, registered)
        if (pair && fingerprint(pair.publicKeyJwk) === fingerprint(registered)) return setNote('Ключ есть на этом устройстве. Сохраните его копию.')
        if (!confirm('Создать новый ключ? Прежние сообщения на этом устройстве останутся недоступны. На других устройствах понадобится копия нового ключа.')) return
        const next = await generateIdentityKeys()
        const { error: updateError } = await supabase.from('profiles').update({ public_key: JSON.stringify(next.publicKeyJwk) })
          .eq('id', uid).eq('public_key', data.public_key).select('id').single()
        if (updateError) throw updateError
        saveIdentityKeys(uid, next)
        setNote('Создан новый ключ. Сохраните его копию.')
      } else {
        const content = await exportBackup(uid, pid, registered, password)
        const link = document.createElement('a')
        link.href = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
        link.download = 'love-chat-key.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 30000)
        setNote('Сохраните файл в надёжном месте. Храните пароль отдельно.')
      }
      setPassword('')
    } catch {
      setNote(action === 'restore' ? 'Проверьте пароль, файл и аккаунт.' : 'Ключ недоступен. Проверьте соединение и откройте чат на прежнем устройстве.')
    } finally { setBusy(false) }
  }
  return (
    <details className="settings-section backup-section">
      <summary className="settings-section-title" style={{ cursor: 'pointer' }}>Ключ чата · резервная копия</summary>
      <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12, fontSize: 14 }}>
        <span>Перед сменой телефона сохраните ключ. Для восстановления на новом устройстве выберите файл и введите тот же пароль. В копии нет переписки.</span>
        <input type="password" autoComplete="new-password" placeholder="Пароль · минимум 12 символов"
          value={password} onChange={e => setPassword(e.target.value)} style={{ fontSize: 16, padding: 10, borderRadius: 12 }} />
        <button className="settings-save-btn" disabled={busy || password.length < 12} onClick={() => transfer('save')}>Сохранить копию ключа</button>
        <label className="backup-file">
          {file ? file.name : 'Выбрать файл копии'}
          <input style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} type="file" accept=".json,application/json" onChange={e => setFile(e.target.files[0])} />
        </label>
        <button className="settings-save-btn" disabled={busy || !file || !password} onClick={() => transfer('restore')}>Восстановить из файла</button>
        <button type="button" disabled={busy} style={{ background: 'transparent', border: 0, color: 'var(--text)' }}
          onClick={() => transfer('reset')}>Нет доступа к старому устройству и копии</button>
        {note && <span role="status">{note}</span>}
      </div>
    </details>
  )
}
