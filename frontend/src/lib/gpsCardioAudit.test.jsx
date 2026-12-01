import { describe, it, expect, beforeEach } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import CardioTracker from '../components/CardioTracker.jsx'
import { CardioRouteSvg, CardioRouteDetailModal } from '../components/CardioRouteModal.jsx'
import CardioModal from '../components/CardioModal.jsx'
import Nutrition from '../views/Nutrition.jsx'
import Settings from '../views/Settings.jsx'
import { useStore, DEF } from '../store/useStore.js'
import { todayISO } from './format.js'
import {
  isValidCoordinate,
  calculateHaversineDistance,
  assessGpsPoint,
  splitCoordinatesIntoSegments,
  calculateExactRouteDistanceKm,
  calculateTotalElapsedSeconds,
  calculateActiveElapsedSeconds,
  formatPace,
  calculateMETCalories
} from './cardioEngine.js'

describe('IRONX — Comprehensive GPS Cardio Audit & HealthKit Removal QA', () => {
  const today = todayISO()

  beforeEach(() => {
    const s = JSON.parse(JSON.stringify(DEF))
    useStore.setState({
      S: s,
      user: { id: 'usr_gps_qa', name: 'QA Runner', email: 'qa@ironx.fit' },
      config: {}
    })
  })

  it('QA-1/12/13/14: Rejects invalid coordinates, low accuracy (>30m), duplicates, out-of-order timestamps & unrealistic teleport jumps', () => {
    expect(isValidCoordinate(NaN, 80.2)).toBe(false)
    expect(isValidCoordinate(95, 80.2)).toBe(false)
    expect(isValidCoordinate(13.08, -190)).toBe(false)
    expect(isValidCoordinate(13.0827, 80.2707)).toBe(true)

    const p0 = { lat: 13.0827, lng: 80.2707, accuracy: 8, timestamp: 100000 }

    // Low GPS accuracy (>30m)
    const lowAcc = assessGpsPoint({ lat: 13.0828, lng: 80.2707, accuracy: 55, timestamp: 103000 }, p0, { activity: 'Walking' })
    expect(lowAcc.accepted).toBe(false)
    expect(lowAcc.reason).toBe('low_accuracy')

    // Duplicate / out-of-order timestamp
    const outOfOrder = assessGpsPoint({ lat: 13.0828, lng: 80.2707, accuracy: 10, timestamp: 99000 }, p0, { activity: 'Walking' })
    expect(outOfOrder.accepted).toBe(false)
    expect(outOfOrder.reason).toBe('out_of_order_or_duplicate_timestamp')

    // Stationary jitter (<1m)
    const jitter = assessGpsPoint({ lat: 13.082702, lng: 80.270702, accuracy: 6, timestamp: 102000 }, p0, { activity: 'Walking' })
    expect(jitter.accepted).toBe(false)
    expect(jitter.reason).toBe('stationary_jitter')

    // Teleportation spike (>20 km/h ceiling for Walking): ~200m in 2 seconds = 360 km/h
    const spike = assessGpsPoint({ lat: 13.0845, lng: 80.2707, accuracy: 6, timestamp: 102000 }, p0, { activity: 'Walking' })
    expect(spike.accepted).toBe(false)
    expect(spike.reason).toBe('impossible_speed_jump')

    // Realistic cycling speed (~30 km/h: 16.7m in 2s) passes Cycling filter
    const bikeMove = assessGpsPoint({ lat: 13.08285, lng: 80.2707, accuracy: 8, timestamp: 102000 }, p0, { activity: 'Cycling' })
    expect(bikeMove.accepted).toBe(true)
  })

  it('QA-4/5/8/11: Pause/Resume and >30s GPS dropouts split route segments & never inflate distance', () => {
    // Regression check: small ~3m steps accumulate accurately without per-step Math.round erasure
    const microWalk = [
      { lat: 13.08270, lng: 80.27070, timestamp: 1000 },
      { lat: 13.08273, lng: 80.27070, timestamp: 3000 }, // ~3.33m
      { lat: 13.08276, lng: 80.27070, timestamp: 5000 }, // ~3.33m
      { lat: 13.08279, lng: 80.27070, timestamp: 7000 }  // ~3.33m -> ~0.01 km total
    ]
    const microDist = calculateExactRouteDistanceKm(microWalk)
    expect(microDist).toBeGreaterThan(0.009)
    expect(microDist).toBeLessThan(0.012)

    // Segment 1: two points 111m apart (20s active interval)
    // Pause (breakBefore: true) after user moves 500m while paused -> must NOT add pause distance!
    // Segment 2: two points 111m apart (20s active interval), followed by 45s dropout (>30s) -> Segment 3: 111m apart
    const coords = [
      { lat: 13.0800, lng: 80.2700, timestamp: 10000 },
      { lat: 13.0810, lng: 80.2700, timestamp: 30000 },
      // Resumed 500m away after pause (explicit breakBefore)
      { lat: 13.0860, lng: 80.2700, timestamp: 180000, breakBefore: true },
      { lat: 13.0870, lng: 80.2700, timestamp: 200000 },
      // Signal lost >30s and re-acquired 300m away (gap = 45s)
      { lat: 13.0900, lng: 80.2700, timestamp: 245000 },
      { lat: 13.0910, lng: 80.2700, timestamp: 265000 }
    ]

    const segments = splitCoordinatesIntoSegments(coords)
    expect(segments.length).toBe(3)

    const exactDist = calculateExactRouteDistanceKm(coords)
    const segSum =
      calculateHaversineDistance(13.0800, 80.2700, 13.0810, 80.2700) +
      calculateHaversineDistance(13.0860, 80.2700, 13.0870, 80.2700) +
      calculateHaversineDistance(13.0900, 80.2700, 13.0910, 80.2700)
    expect(Math.abs(exactDist - segSum)).toBeLessThan(1e-6)
    expect(exactDist).toBeLessThan(0.36) // ~0.333 km total active distance (not 1.2 km!)
  })

  it('QA-4/15: Timestamp-based timers separate active duration from total elapsed time across pauses & refresh', () => {
    const startMs = 1_000_000
    const pauses = [
      { start: 1_060_000, end: 1_120_000 }, // 60s pause
      { start: 1_180_000, end: 1_210_000 }  // 30s pause
    ]
    const nowMs = 1_300_000 // 300s total wall clock
    expect(calculateTotalElapsedSeconds(startMs, null, nowMs)).toBe(300)
    expect(calculateActiveElapsedSeconds(startMs, pauses, 'active', null, nowMs)).toBe(210)
    expect(formatPace(1.0, 300)).toBe(`5'00" /km`)
    expect(calculateMETCalories('Running', 0.5, 70)).toBeGreaterThan(250)
  })

  it('QA-2/3/10/18/19: CardioTracker UI & CardioRouteDetailModal support all 4 activities & offline vector canvas with zero Apple Health references', () => {
    const trackerHtml = renderToString(<CardioTracker />)
    expect(trackerHtml).toContain('Walking')
    expect(trackerHtml).toContain('Jogging')
    expect(trackerHtml).toContain('Running')
    expect(trackerHtml).toContain('Cycling')
    expect(trackerHtml).toContain('Start')
    expect(trackerHtml).toContain('iPhone Safari PWA Tip:')
    expect(trackerHtml).not.toMatch(/Apple Health|HealthKit|CardioWalkingTracker/i)

    const sampleCoords = [
      { lat: 13.0800, lng: 80.2700, timestamp: 10000 },
      { lat: 13.0810, lng: 80.2700, timestamp: 40000 },
      { lat: 13.0850, lng: 80.2710, timestamp: 120000, breakBefore: true },
      { lat: 13.0860, lng: 80.2710, timestamp: 150000 }
    ]
    const svgHtml = renderToString(<CardioRouteSvg coordinates={sampleCoords} />)
    expect(svgHtml).toContain('<polyline')
    expect(svgHtml).toContain('stroke-dasharray="4 4"')
    expect(svgHtml).toMatch(/2(?:<!-- -->|\s)*segments/)

    const detailHtml = renderToString(
      <CardioRouteDetailModal
        session={{
          id: 'c_1',
          date: today,
          activity_type: 'Running',
          duration_min: 12,
          active_duration_sec: 720,
          total_elapsed_sec: 780,
          distance_km: 2.15,
          avg_speed_kmh: 10.8,
          calories_burned: 155,
          source: 'gps',
          status: 'completed',
          start_time: '2026-12-01T06:00:00.000Z',
          end_time: '2026-12-01T06:13:00.000Z',
          pauses: [{ start: 1, end: 2 }],
          coordinates: sampleCoords
        }}
      />
    )
    expect(detailHtml).toContain('Running')
    expect(detailHtml).toContain('2.15')
    expect(detailHtml).toContain('12:00')
    expect(detailHtml).toContain('13:00')
    expect(detailHtml).toContain('10.8 km/h')
    expect(detailHtml).toContain('pause break(s) excluded')
  })

  it('QA-16/20: Entire visible app UI (Health Logs, Cardio Modal, Settings) contains zero Apple Health / HealthKit remnants', () => {
    useStore.setState(state => ({
      ...state,
      S: {
        ...state.S,
        cardioLogs: [
          {
            id: 'gps_hist_1',
            date: today,
            activity_type: 'Cycling',
            duration_min: 20,
            distance_km: 6.4,
            avg_speed_kmh: 19.2,
            calories_burned: 210,
            source: 'gps',
            coordinates: [
              { lat: 13.0800, lng: 80.2700, timestamp: 10000 },
              { lat: 13.0850, lng: 80.2705, timestamp: 40000 }
            ],
            createdAt: new Date().toISOString()
          }
        ]
      }
    }))

    const nutritionHtml = renderToString(
      <MemoryRouter>
        <Nutrition initialTab="cardio" />
      </MemoryRouter>
    )
    expect(nutritionHtml).toContain('GPS Cardio')
    expect(nutritionHtml).toContain('Start GPS Cardio')
    expect(nutritionHtml).toContain('Cardio Log History')
    expect(nutritionHtml).toContain('Cycling')
    expect(nutritionHtml).toContain('View Route')
    expect(nutritionHtml).not.toMatch(/Apple Health|HealthKit|Cardio Walking|Daily Step Tracker/i)

    const modalHtml = renderToString(<CardioModal />)
    expect(modalHtml).toContain('Track Live Outdoor Route with GPS')
    expect(modalHtml).not.toMatch(/Apple Health|HealthKit|Auto Step Tracking/i)

    const settingsHtml = renderToString(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>
    )
    expect(settingsHtml).not.toMatch(/Apple Health|HealthKit|Connect Apple Health/i)
  })
})
