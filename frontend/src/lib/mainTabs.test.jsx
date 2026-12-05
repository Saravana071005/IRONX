import { describe, it, expect, beforeEach } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import TabBar from '../components/TabBar.jsx'
import Sidebar from '../components/Sidebar.jsx'
import Media from '../components/Media.jsx'
import ExerciseDemoModal from '../components/ExerciseDemoModal.jsx'
import ErrorBoundary from '../components/ErrorBoundary.jsx'
import History from '../views/History.jsx'
import Stats from '../views/Stats.jsx'
import Home from '../views/Home.jsx'
import WeeklyPlanner from '../views/WeeklyPlanner.jsx'
import Cardio from '../views/Cardio.jsx'
import ExerciseLibrary from '../views/ExerciseLibrary.jsx'
import Workout from '../views/Workout.jsx'
import Nutrition from '../views/Nutrition.jsx'
import { useStore, DEF } from '../store/useStore.js'
import {
  MAIN_TABS,
  getMainTabIndex,
  getSwipeTargetTab,
  evaluateSwipeNavigation,
  shouldIgnoreTabSwipeTarget,
  canAncestorConsumeHorizontalScroll
} from './mainTabs.js'

describe('IRONX — Restored 8-Tab Bottom Navigation, Swipe Sequence & Reload Stability Fixes', () => {
  beforeEach(() => {
    useStore.setState({
      S: JSON.parse(JSON.stringify(DEF)),
      user: { id: 'usr_nav_qa', name: 'Nav QA', email: 'nav@ironx.fit' },
      config: {}
    })
  })

  it('1. TabBar renders exact 8 canonical tabs in required order including restored History and Stats', () => {
    expect(MAIN_TABS.map(t => t.label)).toEqual([
      'Home',
      'Weekly',
      'Cardio',
      'Exercise Library',
      'Workout',
      'Health Log',
      'History',
      'Stats'
    ])

    const html = renderToString(
      <MemoryRouter initialEntries={['/home']}>
        <TabBar />
      </MemoryRouter>
    )

    const labels = [...html.matchAll(/<span class="tab-label">([^<]+)<\/span>/g)].map(m => m[1])
    expect(labels).toEqual([
      'Home',
      'Weekly',
      'Cardio',
      'Exercise Library',
      'Workout',
      'Health Log',
      'History',
      'Stats'
    ])
  })

  it('2. Active bottom navigation indicator synchronizes accurately across all 8 routes', () => {
    for (const tab of MAIN_TABS) {
      const html = renderToString(
        <MemoryRouter initialEntries={[tab.to]}>
          <TabBar />
        </MemoryRouter>
      )
      const activeMatch = html.match(/class="tab-btn on active"[^>]*aria-label="([^"]+)"/)
      expect(activeMatch?.[1]).toBe(tab.label)
    }
  })

  it('3. Desktop Sidebar displays all 8 restored navigation destinations clearly', () => {
    const sidebarHtml = renderToString(
      <MemoryRouter initialEntries={['/stats']}>
        <Sidebar />
      </MemoryRouter>
    )
    for (const label of ['Home', 'Weekly', 'Cardio', 'Exercise Library', 'Workout', 'Health Log', 'History', 'Stats']) {
      expect(sidebarHtml).toContain(label)
    }
  })

  it('4. Left/right swipe navigation follows exact 8-tab sequential order without circular wrapping', () => {
    // Forward sequence (swipe left -> next tab)
    expect(getSwipeTargetTab('/home', 'left')?.to).toBe('/planner')
    expect(getSwipeTargetTab('/planner', 'left')?.to).toBe('/cardio')
    expect(getSwipeTargetTab('/cardio', 'left')?.to).toBe('/exercise-library')
    expect(getSwipeTargetTab('/exercise-library', 'left')?.to).toBe('/workout')
    expect(getSwipeTargetTab('/workout', 'left')?.to).toBe('/nutrition')
    expect(getSwipeTargetTab('/nutrition', 'left')?.to).toBe('/history')
    expect(getSwipeTargetTab('/history', 'left')?.to).toBe('/stats')
    expect(getSwipeTargetTab('/stats', 'left')).toBeNull() // No wrap past Stats!

    // Backward sequence (swipe right -> previous tab)
    expect(getSwipeTargetTab('/home', 'right')).toBeNull() // No wrap before Home!
    expect(getSwipeTargetTab('/planner', 'right')?.to).toBe('/home')
    expect(getSwipeTargetTab('/cardio', 'right')?.to).toBe('/planner')
    expect(getSwipeTargetTab('/exercise-library', 'right')?.to).toBe('/cardio')
    expect(getSwipeTargetTab('/workout', 'right')?.to).toBe('/exercise-library')
    expect(getSwipeTargetTab('/nutrition', 'right')?.to).toBe('/workout')
    expect(getSwipeTargetTab('/history', 'right')?.to).toBe('/nutrition')
    expect(getSwipeTargetTab('/stats', 'right')?.to).toBe('/history')

    // Nested sub-routes and utility routes do not trigger tab swipe
    expect(getMainTabIndex('/planner/day/mon')).toBe(-1)
    expect(getMainTabIndex('/plan/r/123')).toBe(-1)
    expect(getMainTabIndex('/settings')).toBe(-1)
    expect(getMainTabIndex('/admin')).toBe(-1)
    expect(getSwipeTargetTab('/settings', 'left')).toBeNull()
  })

  it('5. Swipe thresholds permit vertical scrolling and reject accidental or chart/input drags', () => {
    expect(evaluateSwipeNavigation('/home', -40, 120, 180)).toBeNull()
    expect(evaluateSwipeNavigation('/home', -55, 50, 200)).toBeNull()
    expect(evaluateSwipeNavigation('/home', -25, 2, 150)).toBeNull()
    expect(evaluateSwipeNavigation('/home', -75, 10, 320)?.to).toBe('/planner')
    expect(evaluateSwipeNavigation('/nutrition', -42, 4, 170)?.to).toBe('/history')
    expect(evaluateSwipeNavigation('/stats', 80, -8, 300)?.to).toBe('/history')

    const fakeEl = (matched) => ({
      closest: (sel) => (matched && sel.includes(matched) ? {} : null)
    })
    expect(shouldIgnoreTabSwipeTarget(fakeEl('input'))).toBe(true)
    expect(shouldIgnoreTabSwipeTarget(fakeEl('button'))).toBe(true)
    expect(shouldIgnoreTabSwipeTarget(fakeEl('svg:not(.icn)'))).toBe(true)
    expect(shouldIgnoreTabSwipeTarget(fakeEl('[data-no-tab-swipe]'))).toBe(true)
    expect(shouldIgnoreTabSwipeTarget({ closest: () => null })).toBe(false)

    const mockParent = {
      nodeType: 1,
      scrollWidth: 1500,
      clientWidth: 375,
      scrollLeft: 375,
      parentElement: null
    }
    const origGetComputed = globalThis.getComputedStyle
    globalThis.getComputedStyle = () => ({ overflowX: 'auto' })
    try {
      expect(canAncestorConsumeHorizontalScroll(mockParent, -80, null)).toBe(true)
      expect(canAncestorConsumeHorizontalScroll(mockParent, 80, null)).toBe(true)
      mockParent.scrollLeft = 0
      expect(canAncestorConsumeHorizontalScroll(mockParent, -80, null)).toBe(true)
      expect(canAncestorConsumeHorizontalScroll(mockParent, 80, null)).toBe(false)
    } finally {
      globalThis.getComputedStyle = origGetComputed
    }
  })

  it('6. All 8 main views render cleanly including History/Stats with rich data, null guards & ErrorBoundary recovery', () => {
    const richState = {
      ...DEF,
      bodyweight: [{ d: '2026-12-01', w: 80.2, t: 1764576000000 }],
      workouts: [
        null, // verify null safety in history/stats
        {
          id: 'wk_test_1',
          name: 'Upper Day',
          d: '2026-12-02',
          start: 1764662400000,
          end: 1764664200000,
          entries: [
            null,
            { id: '0025', target: { sets: 2, reps: 10 }, sets: [{ w: 40, r: 10, done: true }, { w: 40, r: 10, done: true }] }
          ]
        }
      ],
      cardioLogs: [
        null,
        { id: 'c_test_1', activity: 'Running', d: '2026-12-03', durationMinutes: 25, distanceKm: 4.2 }
      ]
    }
    useStore.setState({ S: richState })

    // Verify all 8 core views render cleanly without errors
    for (const [Comp, route] of [
      [Home, '/home'],
      [WeeklyPlanner, '/planner'],
      [Cardio, '/cardio'],
      [ExerciseLibrary, '/exercise-library'],
      [Workout, '/workout'],
      [Nutrition, '/nutrition'],
      [History, '/history'],
      [Stats, '/stats']
    ]) {
      const html = renderToString(
        <MemoryRouter initialEntries={[route]}>
          <Comp />
        </MemoryRouter>
      )
      expect(html.length).toBeGreaterThan(50)
    }

    // Hook-safe media & demo modal with null vs populated inputs
    expect(renderToString(<Media ex={{ id: 'custom_no_gif' }} />)).toBe('')
    expect(renderToString(<ExerciseDemoModal exercise={null} />)).toBe('')

    // ErrorBoundary fallback displays non-reload in-place Try Again & Go Home recovery UI
    const boundary = new ErrorBoundary({ resetKey: '/stats', children: null })
    boundary.state = { failed: true, error: new Error('Failed to fetch dynamically imported module') }
    const errHtml = renderToString(boundary.render())
    expect(errHtml).toContain('Try Again')
    expect(errHtml).toContain('Go to Home')
  })
})
