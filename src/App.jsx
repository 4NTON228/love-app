import Pair from './components/Pair'
import { useBack } from './hooks/useBack'
import { visit } from './lib/navigation'
import Brand from './components/Brand'
import { sectionFor, sections } from './lib/sections'
import { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react'
import { supabase } from './lib/supabase'
import { subscribeToPush } from './lib/push'
import Auth from './components/Auth'
import Onboarding from './components/Onboarding'
import Home from './components/Home'
import Navigation from './components/Navigation'

const Chat        = lazy(() => import('./components/Chat'))
const Calendar    = lazy(() => import('./components/Calendar'))
const Moments     = lazy(() => import('./components/Moments'))
const Plans       = lazy(() => import('./components/Plans'))
const Settings = lazy(() => import('./components/Settings'))

export default function App() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)
  const [profileLoading, setProfileLoading] = useState(false)
  const [activeTab, changeTab] = useState(() => sectionFor(new URLSearchParams(location.search).get('tab')))
  const trail = useRef(visit(['home'],activeTab))
  const [tabOptions, setTabOptions] = useState({})
  const setActiveTab = useCallback((value, options = {}) => {
    const next = sectionFor(value)
    const order = Object.keys(sections)
    const backwards = order.indexOf(next) < order.indexOf(trail.current.at(-1))
    setTabOptions({ ...options, backwards })
    trail.current = visit(trail.current,next)
    changeTab(next)
    const url = new URL(location.href)
    url.searchParams.set('tab', next)
    history.replaceState(history.state, '', url)
    document.querySelector('.app-content')?.scrollTo(0, 0)
  }, [])

  function goBack() {
    if (session && trail.current.length > 1) setActiveTab(trail.current.at(-2))
  }
  useBack(goBack)

  const [profile, setProfile] = useState(null)
  const [profileError, setProfileError] = useState(false)
  // Сохраняем invite-код из URL до авторизации
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const inviteCode = params.get('invite')
    if (inviteCode) {
      localStorage.setItem('pendingInvite', inviteCode)
      // Убираем из URL чтобы не мешало
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      setSession(session)
      if (session) await loadProfile(session.user.id)
      setLoading(false)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
      if (session) {
        setProfileLoading(true)
        loadProfile(session.user.id).finally(() => setProfileLoading(false))
      } else {
        setProfile(null)
      }
    })

    // Переключаем на чат по сообщению от service worker (тап по уведомлению)
    function onSwMessage(e) {
      if (e.data?.type === 'OPEN_CHAT') setActiveTab('chat')
    }
    navigator.serviceWorker?.addEventListener('message', onSwMessage)

    return () => {
      subscription.unsubscribe()
      navigator.serviceWorker?.removeEventListener('message', onSwMessage)
    }
  }, [setActiveTab])

  async function loadProfile(userId) {
    const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
    setProfileError(Boolean(error))
    if (error) return
    setProfile(data)

    // Принимаем pending invite для уже прошедших онбординг пользователей.
    // Для новых пользователей это handled в StepPartner во время онбординга.
    const pendingInvite = localStorage.getItem('pendingInvite')
    if (pendingInvite && data && !data.partner_id) {
      try {
        const { data: rpcResult, error: rpcErr } = await supabase
          .rpc('connect_partner_by_invite', { p_invite_code: pendingInvite.trim().toLowerCase() })
        if (!rpcErr && !rpcResult?.error) {
          localStorage.removeItem('pendingInvite')
          const { data: updated } = await supabase.from('profiles').select('*').eq('id', userId).single()
          setProfile(updated)
        } else {
          console.warn('Pending invite connect failed:', rpcErr?.message ?? rpcResult?.error)
        }
      } catch (e) {
        console.warn('Pending invite exception:', e)
      }
    }

    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && localStorage.getItem('love.push.' + userId) !== 'off') {
      subscribeToPush(userId)
    }
  }

  const reloadProfile = useCallback(() => {
    if (session?.user?.id) loadProfile(session.user.id)
  }, [session?.user?.id])

  if (loading || (profileLoading && profile?.id !== session?.user?.id)) {
    return <div className="launch" role="status"><Brand/></div>
  }

  if (!session) {
    return <Auth />
  }

  if (profileError && profile?.id !== session.user.id) {
    return <div role="alert" style={{ margin: '20vh auto', maxWidth: 350, padding: 24, textAlign: 'center', color: 'var(--text)' }}>
      <h2>Профиль пока недоступен</h2>
      <p>Проверьте соединение и попробуйте ещё раз.</p>
      <button onClick={reloadProfile} style={{ border: 0, borderRadius: 22, padding: '12px 24px', background: 'var(--ink)', color: 'var(--bg)' }}>Обновить</button>
    </div>
  }

  // Проверяем localStorage-fallback (работает если миграция ещё не запущена)
  const onboardingDoneLocally = !!localStorage.getItem(`ob_done_${session?.user?.id}`)

  // Показываем онбординг новым пользователям:
  // Если пользователь завершил онбординг на этом устройстве — сразу пускаем
  // Иначе: новый профиль (null) или явно не завершённый онбординг
  const needsOnboarding = !onboardingDoneLocally && (
    !profile ||
    profile.onboarding_done === false ||
    (!profile.name && profile.onboarding_done !== true)
  )
  if (needsOnboarding) {
    return (
      <Onboarding
        session={session}
        onComplete={reloadProfile}
        onSignOut={() => supabase.auth.signOut()}
      />
    )
  }

  const renderTab = () => {
    switch (activeTab) {
      case 'home':
        return <Home session={session} profile={profile} onNavigate={setActiveTab} />
      case 'chat':
        return <Chat question={tabOptions.question} key={[session.user.id, profile?.partner_id].join('/')} session={session} profile={profile} darkMode onNavigate={setActiveTab} onBack={goBack} />
      case 'calendar':
        return <Calendar initialDay={tabOptions.date ?? null} session={session} profile={profile} />
      case 'moments':
        return <Moments initialPhoto={tabOptions.photoId} session={session} profile={profile} />
      case 'plans':
        return <Plans initialIdeas={tabOptions.ideas} key={[session.user.id, profile?.partner_id].join('/')} session={session} profile={profile} />
      case 'settings':
        return <Settings session={session} profile={profile} onProfileUpdate={reloadProfile} />
      default:
        return <Home session={session} profile={profile} onNavigate={setActiveTab} />
    }
  }

  return (
    <div className="app dark" data-section={activeTab}>
      <Pair key={[session.user.id,profile?.partner_id].join('/')} uid={session.user.id} profile={profile} onNavigate={setActiveTab} tab={activeTab}>
        <main className="app-content">
          <Suspense fallback={<div className="launch" role="status">Загрузка…</div>}>
            <div key={[session.user.id,profile?.partner_id,activeTab].join('/')} className="tab-anim" data-backwards={tabOptions.backwards}>
              {renderTab()}
            </div>
          </Suspense>
        </main>
        <Navigation activeTab={activeTab} setActiveTab={setActiveTab}/>
      </Pair>
    </div>
  )
}
