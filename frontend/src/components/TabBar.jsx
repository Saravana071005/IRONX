import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { MAIN_TABS } from '../lib/mainTabs.js'
import Icon from './Icon.jsx'

export default function TabBar() {
  const nav = useNavigate()
  const loc = useLocation()
  const hookS = useStore(s => s.S)
  const hookUser = useStore(s => s.user)
  const S = (typeof window === 'undefined' && useStore.getState().S) ? useStore.getState().S : hookS
  const user = (typeof window === 'undefined' && useStore.getState().user) ? useStore.getState().user : hookUser
  const isGuest = useStore(s => s.isGuest())
  const scrollRef = useRef(null)
  const activeBtnRef = useRef(null)

  const cur = loc.pathname.split('/')[1] || 'home'
  const showNav = !!(user || isGuest)

  // Always call hooks unconditionally before early returns (Rules of Hooks compliance)
  useEffect(() => {
    if (!showNav) return
    if (activeBtnRef.current && scrollRef.current) {
      try {
        activeBtnRef.current.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
          inline: 'center'
        })
      } catch {}
    }
  }, [cur, showNav])

  if (!showNav) return null

  // Strictly the 8 canonical navigation tabs in approved order
  const destinations = MAIN_TABS.map(tab => ({
    id: tab.id,
    label: t(tab.label),
    icon: tab.icon,
    to: tab.to,
    active: tab.match(cur),
    badge: tab.id === 'workout' ? !!S?.active : false
  }))

  return (
    <nav
      id="tabbar"
      className="liquid-glass-tabbar"
      role="navigation"
      aria-label="Main Navigation"
    >
      <div className="tabbar-scroll-track" ref={scrollRef}>
        {destinations.map(dest => {
          const isActive = dest.active
          return (
            <button
              key={dest.id}
              ref={isActive ? activeBtnRef : null}
              type="button"
              className={`tab-btn ${isActive ? 'on active' : ''}`}
              onClick={() => nav(dest.to)}
              aria-label={dest.label}
              aria-current={isActive ? 'page' : undefined}
            >
              <div className="tab-icon-wrap">
                <Icon name={dest.icon} />
                {dest.badge && <span className="tab-badge" />}
              </div>
              <span className="tab-label">{dest.label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
