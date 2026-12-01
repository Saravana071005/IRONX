import { describe, it, expect, beforeEach } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import TabBar from '../components/TabBar.jsx'
import Sidebar from '../components/Sidebar.jsx'
import { useStore, DEF } from '../store/useStore.js'
import {
  MAIN_TABS,
  getMainTabIndex,
  getSwipeTargetTab,
  evaluateSwipeNavigation,
  shouldIgnoreTabSwipeTarget,
  canAncestorConsumeHorizontalScroll
} from './mainTabs.js'

describe('IRONX — Bottom Navigation Reorganization & Horizontal Swipe Navigation', () => {
  beforeEach(() => {
    useStore.setState({
      S: JSON.parse(JSON.stringify(DEF)),
      user: { id: 'usr_nav_qa', name: 'Nav QA', email: 'nav@ironx.fit' },
      config: {}
    })
  })

  it('1. TabBar renders strictly the 6 required tabs in exact order without Stats/History/Library/Clock duplicates', () => {
    expect(MAIN_TABS.map(t => t.label)).toEqual([
      'Home',
      'Weekly',
      'Cardio',
      'Exercise Library',
      'Workout',
      'Health Log'
    ])

    const html = renderToString(
      <MemoryRouter initialEntries={['/home']}>
        <TabBar />
      </MemoryRouter>
    )

    // Verify exact order of labels in rendered DOM
    const labels = [...html.matchAll(/<span class="tab-label">([^<]+)<\/span>/g)].map(m => m[1])
    expect(labels).toEqual(['Home', 'Weekly', 'Cardio', 'Exercise Library', 'Workout', 'Health Log'])

    // Verify removed items are NOT in bottom navigation
    expect(labels).not.toContain('Stats')
    expect(labels).not.toContain('History')
    expect(labels).not.toContain('Clock')
    expect(labels).not.toContain('Health Logs')
  })

  it('2. Active bottom navigation indicator synchronizes accurately with every main route', () => {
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

  it('3. Sidebar and secondary views (Stats, History) remain preserved untouched', () => {
    const sidebarHtml = renderToString(
      <MemoryRouter initialEntries={['/stats']}>
        <Sidebar />
      </MemoryRouter>
    )
    expect(sidebarHtml).toContain('Stats')
    expect(sidebarHtml).toContain('History')
    expect(sidebarHtml).toContain('Cardio')
  })

  it('4. Left/right swipe navigation follows exact sequential order without circular wrapping', () => {
    // Forward sequence (swipe left -> next tab)
    expect(getSwipeTargetTab('/home', 'left')?.to).toBe('/planner')
    expect(getSwipeTargetTab('/planner', 'left')?.to).toBe('/cardio')
    expect(getSwipeTargetTab('/cardio', 'left')?.to).toBe('/exercise-library')
    expect(getSwipeTargetTab('/exercise-library', 'left')?.to).toBe('/workout')
    expect(getSwipeTargetTab('/workout', 'left')?.to).toBe('/nutrition')
    expect(getSwipeTargetTab('/nutrition', 'left')).toBeNull() // No wrap past Health Log!

    // Backward sequence (swipe right -> previous tab)
    expect(getSwipeTargetTab('/home', 'right')).toBeNull() // No wrap before Home!
    expect(getSwipeTargetTab('/planner', 'right')?.to).toBe('/home')
    expect(getSwipeTargetTab('/cardio', 'right')?.to).toBe('/planner')
    expect(getSwipeTargetTab('/exercise-library', 'right')?.to).toBe('/cardio')
    expect(getSwipeTargetTab('/workout', 'right')?.to).toBe('/exercise-library')
    expect(getSwipeTargetTab('/nutrition', 'right')?.to).toBe('/workout')

    // Non-main sub-routes do not trigger tab swipe
    expect(getMainTabIndex('/planner/day/mon')).toBe(-1)
    expect(getMainTabIndex('/plan/r/123')).toBe(-1)
    expect(getMainTabIndex('/stats')).toBe(-1)
    expect(getMainTabIndex('/history')).toBe(-1)
    expect(getMainTabIndex('/settings')).toBe(-1)
    expect(getSwipeTargetTab('/settings', 'left')).toBeNull()
  })

  it('5. Swipe thresholds permit vertical scrolling and reject accidental / ambiguous drags', () => {
    // Vertical scroll dominates -> rejected
    expect(evaluateSwipeNavigation('/home', -40, 120, 180)).toBeNull()
    expect(evaluateSwipeNavigation('/home', -55, 50, 200)).toBeNull()

    // Tiny accidental touch jitter -> rejected
    expect(evaluateSwipeNavigation('/home', -25, 2, 150)).toBeNull()

    // Slow partial drag under 60px -> rejected
    expect(evaluateSwipeNavigation('/home', -45, 5, 450)).toBeNull()

    // Deliberate full horizontal swipe left (>=60px) -> Weekly
    expect(evaluateSwipeNavigation('/home', -75, 10, 320)?.to).toBe('/planner')

    // Fast horizontal flick left (42px in 170ms) -> Weekly
    expect(evaluateSwipeNavigation('/home', -42, 4, 170)?.to).toBe('/planner')

    // Deliberate swipe right on Cardio -> Weekly
    expect(evaluateSwipeNavigation('/cardio', 80, -8, 300)?.to).toBe('/planner')
  })

  it('6. Interactive widgets & inner horizontal scrollers are protected from accidental page swipes', () => {
    const fakeEl = (matched) => ({
      closest: (sel) => (matched && sel.includes(matched) ? {} : null)
    })

    expect(shouldIgnoreTabSwipeTarget(fakeEl('input'))).toBe(true)
    expect(shouldIgnoreTabSwipeTarget(fakeEl('button'))).toBe(true)
    expect(shouldIgnoreTabSwipeTarget(fakeEl('[role="slider"]'))).toBe(true)
    expect(shouldIgnoreTabSwipeTarget(fakeEl('canvas'))).toBe(true)
    expect(shouldIgnoreTabSwipeTarget(fakeEl('svg:not(.icn)'))).toBe(true)
    expect(shouldIgnoreTabSwipeTarget(fakeEl('[data-no-tab-swipe]'))).toBe(true)
    expect(shouldIgnoreTabSwipeTarget({ closest: () => null })).toBe(false)

    // Mock nested horizontal scroll container like Health Log slides (.health-swipe-track)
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
      // At Slide 1 (scrollLeft=375), both left and right swipes belong to inner scroller
      expect(canAncestorConsumeHorizontalScroll(mockParent, -80, null)).toBe(true)
      expect(canAncestorConsumeHorizontalScroll(mockParent, 80, null)).toBe(true)

      // At Slide 0 (scrollLeft=0), swiping left belongs to inner scroller, swiping right can navigate back to Workout!
      mockParent.scrollLeft = 0
      expect(canAncestorConsumeHorizontalScroll(mockParent, -80, null)).toBe(true)
      expect(canAncestorConsumeHorizontalScroll(mockParent, 80, null)).toBe(false)
    } finally {
      globalThis.getComputedStyle = origGetComputed
    }
  })
})
