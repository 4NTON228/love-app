import Pair from './components/Pair'
import { useBack } from './hooks/useBack'
import { visit } from './lib/navigation'
import Brand from './components/Brand'
import { sectionFor, sections } from './lib/sections'
import { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react'
import { supabase } from './lib/supabase'
import { restorePush, disconnectPush } from './lib/push'
import Auth, { ResetPassword } from './components/Auth'
import Onboarding, { StepPartner } from './components/Onboarding'
import Home from './components/Home'
import Navigation from './components/Navigation'

const screens = {
  chat: () => import('./components/Chat'),
  calendar: () => import('./components/Calendar'),
  moments: () => import('./components/Moments'),
  plans: () => import('./components/Plans'),
  settings: () => import('./components/Settings'),
}
const Chat = lazy(screens.chat)
const Calendar = lazy(screens.calendar)
const Moments = lazy(screens.moments)
const Plans = lazy(screens.plans)
const Settings = lazy(screens.settings)

// Start downloading a section as soon as the user presses the tab. No photo
// or database requests are made for unvisited screens.
function prepareTab(id) {
  if (Object.hasOwn(screens,id)) screens[id]().catch(() => {})
}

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
  const [reset, setReset] = useState(false)
  const [invitation, setInvitation] = useState(() => {
    const code = new URLSearchParams(location.search).get('invite') ?? sessionStorage.getItem('love.invite')
    return /^[a-z0-9-]{4,64}$/i.test(code || '') ? code.toLowerCase() : null
  })
  const discardInvite = useCallback(() => {
    sessionStorage.removeItem('love.invite')
    setInvitation(null)
  }, [])
  useEffect(() => {
    localStorage.removeItem('pendingInvite')
    if (invitation) sessionStorage.setItem('love.invite', invitation)
    const url = new URL(location.href)
    if (url.searchParams.has('invite')) {
      url.searchParams.delete('invite')
      history.replaceState(history.state, '', url)
    }
  }, [invitation])

  // Only INITIAL_SESSION and subsequent auth events drive the session. A slow
  // request for a previous account must never replace the active profile.
  const owner = useRef(null)
  const generation = useRef(0)
  const loadProfile = useCallback(async userId => {
    if (!userId || owner.current !== userId) return
    const id = ++generation.current
    setProfileLoading(true)
    try {
      const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
      if (id !== generation.current) return
      if (error || (data && data.id !== userId)) throw new Error('Profile unavailable')
      setProfileError(false)
      setProfile(data)
      if (data?.partner_id) discardInvite()
      restorePush(userId).catch(() => {})
    } catch {
      if (id === generation.current) setProfileError(true)
    } finally {
      if (id === generation.current) setProfileLoading(false)
    }
  }, [discardInvite])

  useEffect(() => {
    const version = generation
    let profileTimer
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      const userId = next?.user?.id
      const changed = userId !== owner.current
      if (changed) {
        generation.current++
        if (owner.current) {
          disconnectPush()
          discardInvite()
          setTabOptions({})
          trail.current = ['home']
          changeTab('home')
        }
        owner.current = userId
        setProfile(null)
        setProfileError(false)
        setProfileLoading(!!userId)
        setReset(false)
      }
      if (event === 'PASSWORD_RECOVERY' && userId) {
        discardInvite()
        setReset(true)
      }
      setSession(next)
      setLoading(false)
      // Let the auth callback finish before starting another Supabase request.
      if (userId && (changed || event !== 'TOKEN_REFRESHED')) {
        clearTimeout(profileTimer)
        profileTimer = setTimeout(() => loadProfile(userId), 0)
      }
    })
    function onSwMessage(e) {
      if (e.data?.type === 'OPEN_CHAT' && e.source === navigator.serviceWorker.controller) setActiveTab('chat')
    }
    navigator.serviceWorker?.addEventListener('message', onSwMessage)
    return () => {
      version.current++
      clearTimeout(profileTimer)
      subscription.unsubscribe()
      navigator.serviceWorker?.removeEventListener('message', onSwMessage)
    }
  }, [setActiveTab, loadProfile, discardInvite])

  const reloadProfile = useCallback(() => {
    if (session?.user?.id) loadProfile(session.user.id)
  }, [session?.user?.id, loadProfile])

  if (reset && session) return <ResetPassword onDone={() => setReset(false)} />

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
        key={session.user.id}
        pendingInvite={invitation}
        onComplete={() => { discardInvite(); reloadProfile() }}
        onSignOut={() => supabase.auth.signOut()}
      />
    )
  }

  if (invitation && !profile?.partner_id) {
    return <div className="intro">
      <StepPartner key={session.user.id} session={session} pendingInvite={invitation}
        onFinish={() => { discardInvite(); reloadProfile() }} />
    </div>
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
        <Navigation prepareTab={prepareTab} activeTab={activeTab} setActiveTab={setActiveTab}/>
      </Pair>
    </div>
  )
}
