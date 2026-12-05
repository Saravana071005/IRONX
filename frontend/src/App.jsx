import { useEffect, useState, useRef, lazy, Suspense } from 'react'
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { bindUI } from './components/ui.jsx'
import { ACCENTS } from './lib/format.js'
import { setLang, useLang, t } from './lib/i18n.js'
import { setNav } from './lib/nav.js'
import { useWakeLock } from './lib/wakelock.js'
import { applyThemeToDocument } from './lib/themes.js'
import {
  MAIN_TABS,
  getMainTabIndex,
  shouldIgnoreTabSwipeTarget,
  canAncestorConsumeHorizontalScroll,
  evaluateSwipeNavigation
} from './lib/mainTabs.js'
import Icon from './components/Icon.jsx'
import IronXLogo from './components/IronXLogo.jsx'
import TabBar from './components/TabBar.jsx'
import Sidebar from './components/Sidebar.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import Modals from './components/Modals.jsx'
import Toast from './components/Toast.jsx'
import RestTimer from './components/RestTimer.jsx'

// On-demand start flow to decouple heavy sheets modal bundle from initial load
const handleStartFlow = (...args) => import('./sheets.jsx').then(m => m.startFlow(...args))

// Resilient lazy loader: retries transient network failures once, and if a post-deploy
// stale HTML/SW cache references an expired chunk hash, purges SW caches & recovers cleanly at most once.
function lazyWithRetry(importer) {
  return lazy(async () => {
    try {
      const mod = await importer()
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('ironx_chunk_recovered')
      }
      return mod
    } catch (firstErr) {
      await new Promise(r => setTimeout(r, 350))
      try {
        const mod = await importer()
        return mod
      } catch (retryErr) {
        const msg = String(retryErr?.message || firstErr?.message || '')
        const isChunkErr = /dynamically imported module|Loading chunk|Importing a module script failed|Failed to fetch/i.test(msg)
        if (
          isChunkErr &&
          typeof window !== 'undefined' &&
          typeof navigator !== 'undefined' &&
          navigator.onLine !== false &&
          typeof sessionStorage !== 'undefined' &&
          sessionStorage.getItem('ironx_chunk_recovered') !== '1'
        ) {
          sessionStorage.setItem('ironx_chunk_recovered', '1')
          try {
            if ('caches' in window) {
              const keys = await caches.keys()
              await Promise.all(keys.filter(k => k.startsWith('ironx-')).map(k => caches.delete(k)))
            }
          } catch {}
          window.location.reload()
          return new Promise(() => {})
        }
        throw retryErr
      }
    }
  })
}

// Lazy-loaded views and routes for optimal bundle code splitting
const Login = lazyWithRetry(() => import('./views/Login.jsx'))
const Home = lazyWithRetry(() => import('./views/Home.jsx'))

// Lazy-loaded routes for code-splitting and ultra-fast initial bundle
const Plan = lazyWithRetry(() => import('./views/Plan.jsx'))
const RoutineEdit = lazyWithRetry(() => import('./views/RoutineEdit.jsx'))
const Workout = lazyWithRetry(() => import('./views/Workout.jsx'))
const Stats = lazyWithRetry(() => import('./views/Stats.jsx'))
const History = lazyWithRetry(() => import('./views/History.jsx'))
const Library = lazyWithRetry(() => import('./views/Library.jsx'))
const Settings = lazyWithRetry(() => import('./views/Settings.jsx'))
const Admin = lazyWithRetry(() => import('./views/Admin.jsx'))
const Nutrition = lazyWithRetry(() => import('./views/Nutrition.jsx'))
const Cardio = lazyWithRetry(() => import('./views/Cardio.jsx'))
const WeeklyPlanner = lazyWithRetry(() => import('./views/WeeklyPlanner.jsx'))
const DayPlanner = lazyWithRetry(() => import('./views/DayPlanner.jsx'))
const ExerciseLibrary = lazyWithRetry(() => import('./views/ExerciseLibrary.jsx'))
const ProfileSetup = lazyWithRetry(() => import('./views/ProfileSetup.jsx'))
const AuthCallback = lazyWithRetry(() => import('./views/AuthCallback.jsx'))

bindUI(useUI)   // lets the shared controls open sheets without importing the store at module scope

function applyPrefs(S) {
  const de = document.documentElement
  const isLight = S.theme === 'light'
  de.dataset.theme = isLight ? 'light' : 'dark'
  de.dataset.accent = ACCENTS[S.accent] ? S.accent : 'mint'
  if (S.stealthDim && S.stealthMode) de.classList.add('stealth-dim')
  else de.classList.remove('stealth-dim')
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = isLight ? '#F5F5F5' : '#09090B'
  if (typeof document !== 'undefined' && document.body) {
    document.body.style.backgroundColor = isLight ? '#F5F5F5' : '#09090B'
  }
  applyThemeToDocument(S)
}

function Shell() {
  const navigate = useNavigate()
  const loc = useLocation()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const ready = useStore(s => s.ready)
  const isGuest = useStore(s => s.isGuest())
  const langV = useLang()   // re-renders the whole shell when the language (pack) changes
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [swipeDragX, setSwipeDragX] = useState(0)
  const [navTransitionClass, setNavTransitionClass] = useState('vfade')

  const appContainerRef = useRef(null)
  const swipeStateRef = useRef({ active: false, startX: 0, startY: 0, startTime: 0, axis: null, target: null, mode: null })
  const prevTabIdxRef = useRef(getMainTabIndex(loc.pathname))

  useEffect(() => { setNav(navigate) }, [navigate])
  useEffect(() => {
    if (typeof window === 'undefined') return
    let lastShownAt = 0
    const onAuthExpired = () => {
      const now = Date.now()
      if (now - lastShownAt < 30000) return
      lastShownAt = now
      try {
        useUI.getState().toast(t('Session expired — please sign in again to sync cloud data'))
      } catch {}
    }
    window.addEventListener('ironx:auth-expired', onAuthExpired)
    return () => window.removeEventListener('ironx:auth-expired', onAuthExpired)
  }, [])
  useEffect(() => { applyPrefs(S) }, [S.theme, S.accent, S.stealthDim, S.stealthMode])
  useEffect(() => { setLang(S.lang || 'en') }, [S.lang])
  useEffect(() => { document.documentElement.lang = S.lang || 'en' }, [langV, S.lang])

  // Directional transition class on tab switch & scroll reset
  useEffect(() => {
    const nextIdx = getMainTabIndex(loc.pathname)
    const prevIdx = prevTabIdxRef.current
    if (nextIdx >= 0 && prevIdx >= 0 && nextIdx !== prevIdx) {
      setNavTransitionClass(nextIdx > prevIdx ? 'vfade swipe-enter-left' : 'vfade swipe-enter-right')
    } else {
      setNavTransitionClass('vfade')
    }
    prevTabIdxRef.current = nextIdx
    setSwipeDragX(0)
    window.scrollTo(0, 0)
    setMobileDrawerOpen(false)
  }, [loc.pathname])
  // bound to the workout, not to the route — checking Stats mid-session keeps the screen on
  useWakeLock(!!S.active && S.keepAwake !== false)

  // Mobile visualViewport and virtual keyboard tracking
  useEffect(() => {
    const updateViewport = () => {
      const vv = window.visualViewport
      const height = vv ? vv.height : window.innerHeight
      document.documentElement.style.setProperty('--vvh', `${height}px`)

      const isKeyboard = height < window.innerHeight * 0.82
      if (isKeyboard) {
        document.body.classList.add('keyboard-open')
      } else {
        document.body.classList.remove('keyboard-open')
      }
    }

    updateViewport()
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateViewport)
      window.visualViewport.addEventListener('scroll', updateViewport)
    }
    window.addEventListener('resize', updateViewport)

    const onFocusIn = (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) {
        document.body.classList.add('input-focused')
        setTimeout(() => {
          if (document.activeElement === e.target && typeof e.target.scrollIntoView === 'function') {
            e.target.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
          }
        }, 300)
      }
    }
    const onFocusOut = () => {
      document.body.classList.remove('input-focused')
    }
    window.addEventListener('focusin', onFocusIn)
    window.addEventListener('focusout', onFocusOut)

    return () => {
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', updateViewport)
        window.visualViewport.removeEventListener('scroll', updateViewport)
      }
      window.removeEventListener('resize', updateViewport)
      window.removeEventListener('focusin', onFocusIn)
      window.removeEventListener('focusout', onFocusOut)
    }
  }, [])

  const isAuthCallback = loc.pathname === '/auth-callback'
  const isProfileSetup = loc.pathname === '/profile-setup'
  const authed = user || isGuest

  // Horizontal swipe navigation handlers for the 8 main tabs (touch on mobile PWA + quick mouse drag on desktop)
  const isSwipeAllowedNow = (target) => {
    if (!authed || isAuthCallback || isProfileSetup) return false
    if (getMainTabIndex(loc.pathname) < 0) return false
    if (typeof document !== 'undefined') {
      if (document.querySelector('#modal-root.open')) return false
      if (document.body.classList.contains('keyboard-open') || document.body.classList.contains('input-focused')) return false
    }
    if (shouldIgnoreTabSwipeTarget(target)) return false
    return true
  }

  const handleTabSwipeStart = (clientX, clientY, target, mode) => {
    if (!isSwipeAllowedNow(target)) {
      swipeStateRef.current.active = false
      return
    }
    swipeStateRef.current = {
      active: true,
      startX: clientX,
      startY: clientY,
      startTime: Date.now(),
      axis: null,
      target,
      mode
    }
  }

  const handleTabSwipeMove = (clientX, clientY) => {
    const st = swipeStateRef.current
    if (!st.active) return
    const dx = clientX - st.startX
    const dy = clientY - st.startY

    if (!st.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return
      if (Math.abs(dy) * 1.25 >= Math.abs(dx)) {
        // Vertical scrolling wins cleanly
        st.axis = 'y'
        st.active = false
        return
      }
      if (canAncestorConsumeHorizontalScroll(st.target, dx, appContainerRef.current)) {
        // Yield to nested horizontal scroll (e.g. Health Log sections, wide tables)
        st.axis = 'nested'
        st.active = false
        return
      }
      st.axis = 'x'
    }

    if (st.axis === 'x' && st.mode === 'touch') {
      const idx = getMainTabIndex(loc.pathname)
      const atLeftBoundary = dx > 0 && idx <= 0
      const atRightBoundary = dx < 0 && idx >= MAIN_TABS.length - 1
      if (atLeftBoundary || atRightBoundary) {
        setSwipeDragX(0)
      } else {
        const clamped = Math.max(-90, Math.min(90, dx * 0.35))
        setSwipeDragX(Math.round(clamped))
      }
    }
  }

  const handleTabSwipeEnd = (clientX, clientY) => {
    const st = swipeStateRef.current
    if (!st.active) {
      setSwipeDragX(0)
      return
    }
    const dx = clientX - st.startX
    const dy = clientY - st.startY
    const elapsed = Date.now() - st.startTime
    const wasX = st.axis === 'x'
    const mode = st.mode
    st.active = false
    setSwipeDragX(0)

    if (!wasX) return
    if (typeof window !== 'undefined' && mode === 'mouse') {
      const sel = window.getSelection?.()?.toString()
      if (sel && sel.length > 0) return
    }

    const opts = mode === 'mouse'
      ? { minDistancePx: 85, flickDistancePx: 85, maxFlickMs: 360, axisRatio: 1.5 }
      : { minDistancePx: 60, flickDistancePx: 36, maxFlickMs: 260, axisRatio: 1.35 }

    const targetTab = evaluateSwipeNavigation(loc.pathname, dx, dy, elapsed, opts)
    if (targetTab) {
      navigate(targetTab.to)
    }
  }

  // Profile setup redirect: If user is authenticated via Google but profile setup is incomplete,
  // guide them into the existing profile setup flow.
  useEffect(() => {
    if (ready && user && !isGuest && !user.profile?.completed && !isProfileSetup && !isAuthCallback) {
      navigate('/profile-setup', { replace: true })
    }
  }, [ready, user, isGuest, isProfileSetup, isAuthCallback, navigate])

  // Simple loading screen while initializing — pure black background, small spinner, "Loading..."
  // No logo, brand name, slogan, decorative glow, or additional text.
  if (!ready && !isAuthCallback) {
    return (
      <div
        id="app"
        style={{
          background: '#000000',
          minHeight: '100vh',
          width: '100vw',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '12px'
        }}
        role="status"
        aria-live="polite"
      >
        <div className="simple-loading-spinner" />
        <span style={{ color: 'rgba(255, 255, 255, 0.75)', fontSize: '13px', fontWeight: 500, letterSpacing: '0.02em', fontFamily: 'var(--font-sans)' }}>
          Loading...
        </span>
      </div>
    )
  }

  return (
    <>
      <div className="layout-shell">
        <Sidebar
          onStart={handleStartFlow}
          mobileOpen={mobileDrawerOpen}
          onClose={() => setMobileDrawerOpen(false)}
        />
        <main className="layout-main">
          {authed && (
            <header className="mobile-header-bar" role="banner">
              <div className="mobile-header-left" style={{ width: 38, minWidth: 38, display: 'flex', alignItems: 'center' }} />
              <div className="mobile-header-brand" onClick={() => navigate('/home')} style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', flex: 1, background: 'transparent', border: 'none', boxShadow: 'none' }}>
                <IronXLogo size={28} />
                <span className="sidebar-brand-title" style={{ fontSize: '18px', fontWeight: 800, letterSpacing: '0.04em', color: 'var(--label)' }}>IRONX</span>
              </div>
              <div className="mobile-header-actions" style={{ minWidth: 38, display: 'flex', justifyContent: 'flex-end', alignItems: 'center' }}>
                {S.active ? (
                  <button
                    className="mobile-header-active-pill"
                    onClick={() => navigate('/workout')}
                    title={t('Resume active workout')}
                  >
                    <span className="mobile-active-pulse" />
                    <span>{t('Active')}</span>
                  </button>
                ) : (
                  <button
                    className="mobile-header-btn"
                    onClick={() => navigate('/settings')}
                    aria-label={t('Settings')}
                  >
                    <Icon name="gear" />
                  </button>
                )}
              </div>
            </header>
          )}

          {/* keyed on the route: a view that throws is contained, and switching tabs
              re-mounts the boundary, so the tab bar is always a way out */}
          <div
            id="app"
            ref={appContainerRef}
            className={navTransitionClass}
            key={loc.pathname}
            style={swipeDragX !== 0 ? { transform: `translate3d(${swipeDragX}px, 0, 0)`, transition: 'none' } : undefined}
            onTouchStart={(e) => {
              if (e.touches.length === 1) {
                handleTabSwipeStart(e.touches[0].clientX, e.touches[0].clientY, e.target, 'touch')
              } else {
                swipeStateRef.current.active = false
                setSwipeDragX(0)
              }
            }}
            onTouchMove={(e) => {
              if (e.touches.length === 1) {
                handleTabSwipeMove(e.touches[0].clientX, e.touches[0].clientY)
              }
            }}
            onTouchEnd={(e) => {
              const tPt = e.changedTouches?.[0]
              if (tPt) handleTabSwipeEnd(tPt.clientX, tPt.clientY)
              else setSwipeDragX(0)
            }}
            onTouchCancel={() => {
              swipeStateRef.current.active = false
              setSwipeDragX(0)
            }}
            onMouseDown={(e) => {
              if (e.button === 0) {
                handleTabSwipeStart(e.clientX, e.clientY, e.target, 'mouse')
              }
            }}
            onMouseMove={(e) => {
              if (swipeStateRef.current.active && swipeStateRef.current.mode === 'mouse') {
                handleTabSwipeMove(e.clientX, e.clientY)
              }
            }}
            onMouseUp={(e) => {
              if (swipeStateRef.current.mode === 'mouse') {
                handleTabSwipeEnd(e.clientX, e.clientY)
              }
            }}
          >
            <ErrorBoundary resetKey={loc.pathname}>
              <Suspense fallback={
                <div style={{ paddingTop: '38vh', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                  <div className="simple-loading-spinner" />
                  <span style={{ fontSize: 12, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--label-3)' }}>Loading...</span>
                </div>
              }>
                {!authed && !isAuthCallback ? <Login /> : (
                  <Routes>
                    <Route path="/auth-callback" element={<AuthCallback />} />
                    <Route path="/profile-setup" element={<ProfileSetup />} />
                    <Route path="/home" element={<Home />} />
                    <Route path="/" element={<Navigate to="/home" replace />} />
                    <Route path="/planner" element={<WeeklyPlanner />} />
                    <Route path="/planner/day/:dayId" element={<DayPlanner />} />
                    <Route path="/exercise-library" element={<ExerciseLibrary />} />
                    <Route path="/plan" element={<Plan />} />
                    <Route path="/plan/r/:id" element={<RoutineEdit />} />
                    <Route path="/workout" element={<Workout />} />
                    <Route path="/stats" element={<Stats />} />
                    <Route path="/history" element={<History />} />
                    <Route path="/library" element={<Library />} />
                    <Route path="/nutrition" element={<Nutrition />} />
                    <Route path="/cardio" element={<Cardio />} />
                    <Route path="/settings" element={<Settings />} />
                    <Route path="/admin" element={user?.admin ? <Admin /> : <Navigate to="/home" replace />} />
                    <Route path="*" element={<Navigate to={authed ? "/home" : "/"} replace />} />
                  </Routes>
                )}
              </Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>
      <TabBar onStart={handleStartFlow} />
      <RestTimer />
      <ErrorBoundary><Modals /></ErrorBoundary>
      <Toast />
    </>
  )
}

export default function App() {
  const boot = useStore(s => s.boot)
  useEffect(() => { boot() }, [boot])
  return <HashRouter><Shell /></HashRouter>
}
