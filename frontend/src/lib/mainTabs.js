/**
 * IRONX Canonical Main Bottom Navigation Order & Swipe Navigation Logic
 * Strictly maintains non-circular left/right navigation across the 8 primary tabs:
 * Home -> Weekly -> Cardio -> Exercise Library -> Workout -> Health Log -> History -> Stats
 */

export const MAIN_TABS = [
  {
    id: 'home',
    label: 'Home',
    icon: 'house',
    to: '/home',
    match: (cur) => cur === 'home' || cur === ''
  },
  {
    id: 'weekly',
    label: 'Weekly',
    icon: 'calendar',
    to: '/planner',
    match: (cur) => cur === 'planner'
  },
  {
    id: 'cardio',
    label: 'Cardio',
    icon: 'figureRun',
    to: '/cardio',
    match: (cur) => cur === 'cardio'
  },
  {
    id: 'exercises',
    label: 'Exercise Library',
    icon: 'book',
    to: '/exercise-library',
    match: (cur) => cur === 'exercise-library' || cur === 'library'
  },
  {
    id: 'workout',
    label: 'Workout',
    icon: 'dumbbell',
    to: '/workout',
    match: (cur) => cur === 'workout' || cur === 'plan'
  },
  {
    id: 'health',
    label: 'Health Log',
    icon: 'nutrition',
    to: '/nutrition',
    match: (cur) => cur === 'nutrition'
  },
  {
    id: 'history',
    label: 'History',
    icon: 'history',
    to: '/history',
    match: (cur) => cur === 'history'
  },
  {
    id: 'stats',
    label: 'Stats',
    icon: 'chart',
    to: '/stats',
    match: (cur) => cur === 'stats'
  }
]

/**
 * Resolves the active index (0..7) ONLY when the user is on a top-level main tab route.
 * Sub-routes (e.g. /planner/day/mon, /plan/r/123) and utility pages (/settings, /admin)
 * return -1 so nested editors or detail views are never accidentally swiped away.
 */
export function getMainTabIndex(pathname) {
  if (!pathname || pathname === '/') return 0
  const segments = String(pathname).split('/').filter(Boolean)
  if (segments.length > 1) return -1
  const cur = segments[0] || 'home'
  return MAIN_TABS.findIndex(tab => tab.match(cur))
}

/**
 * Returns the target tab object for a swipe direction ('left' -> next, 'right' -> previous).
 * Non-circular: returns null at boundaries (Home swiped right, Stats swiped left).
 */
export function getSwipeTargetTab(pathname, direction) {
  const idx = getMainTabIndex(pathname)
  if (idx < 0) return null
  if (direction === 'left') {
    return idx < MAIN_TABS.length - 1 ? MAIN_TABS[idx + 1] : null
  }
  if (direction === 'right') {
    return idx > 0 ? MAIN_TABS[idx - 1] : null
  }
  return null
}

const INTERACTIVE_SELECTOR = [
  'input',
  'textarea',
  'select',
  'option',
  'button',
  'a',
  'label',
  'canvas',
  'svg:not(.icn)',
  '[role="slider"]',
  '[role="switch"]',
  '[contenteditable="true"]',
  '#tabbar',
  '#sidebar',
  '#modal-root',
  '[data-nodrag]',
  '[data-no-tab-swipe]'
].join(', ')

/**
 * Checks whether a touch/pointer interaction started inside an interactive widget
 * (forms, buttons, sliders, charts, nav bars, modals) that must own the gesture.
 */
export function shouldIgnoreTabSwipeTarget(target) {
  if (!target || typeof target.closest !== 'function') return false
  return Boolean(target.closest(INTERACTIVE_SELECTOR))
}

/**
 * Checks whether an ancestor horizontal scroll container (e.g. Health Log's swipe track,
 * horizontal table, chip strip) can consume a horizontal swipe in the requested delta direction.
 * dx < 0 means finger moves left (trying to scroll content right / scrollLeft increases).
 * dx > 0 means finger moves right (trying to scroll content left / scrollLeft decreases).
 */
export function canAncestorConsumeHorizontalScroll(target, dx, boundaryEl = null) {
  const bodyEl = typeof document !== 'undefined' ? document.body : null
  let el = target && target.nodeType === 1 ? target : target?.parentElement
  while (el && el !== boundaryEl && el !== bodyEl) {
    const sw = el.scrollWidth || 0
    const cw = el.clientWidth || 0
    if (sw > cw + 4) {
      let overflowX = 'visible'
      try {
        overflowX = typeof getComputedStyle === 'function' ? getComputedStyle(el).overflowX : 'visible'
      } catch {}
      if (overflowX === 'auto' || overflowX === 'scroll') {
        const sl = el.scrollLeft || 0
        if (dx < 0 && sl + cw < sw - 4) return true
        if (dx > 0 && sl > 4) return true
      }
    }
    el = el.parentElement
  }
  return false
}

/**
 * Pure threshold evaluator determining whether a completed gesture qualifies as a horizontal tab switch.
 */
export function evaluateSwipeNavigation(pathname, dx, dy, elapsedMs, options = {}) {
  const { minDistancePx = 60, flickDistancePx = 36, maxFlickMs = 260, axisRatio = 1.35 } = options
  const absX = Math.abs(dx)
  const absY = Math.abs(dy)
  if (absX < flickDistancePx) return null
  if (absX <= absY * axisRatio) return null
  const isFlick = absX >= flickDistancePx && elapsedMs <= maxFlickMs
  const isFullSwipe = absX >= minDistancePx
  if (!isFlick && !isFullSwipe) return null
  const direction = dx < 0 ? 'left' : 'right'
  return getSwipeTargetTab(pathname, direction)
}
