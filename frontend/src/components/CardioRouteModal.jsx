import React from 'react'
import Icon from './Icon.jsx'
import { t } from '../lib/i18n.js'
import {
  splitCoordinatesIntoSegments,
  formatPace,
  calculateExactRouteDistanceKm
} from '../lib/cardioEngine.js'

/**
 * Monochrome SVG vector route renderer that handles multiple discontinuous segments
 * cleanly (never draws bridges across pause breaks or >30s GPS dropouts).
 */
export function CardioRouteSvg({ coordinates = [], height = 160, showGrid = true }) {
  const validCoords = Array.isArray(coordinates)
    ? coordinates.filter(c => c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng)))
    : []

  const segments = splitCoordinatesIntoSegments(validCoords)

  if (validCoords.length === 0) {
    return (
      <div
        style={{
          height,
          background: '#111114',
          border: '1px solid #303036',
          borderRadius: 12,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#71717A',
          fontSize: 12,
          gap: 6
        }}
      >
        <Icon name="navigation" size={20} style={{ opacity: 0.6 }} />
        <span>{t('No GPS route points recorded')}</span>
      </div>
    )
  }

  let minLat = Infinity
  let maxLat = -Infinity
  let minLng = Infinity
  let maxLng = -Infinity
  for (const pt of validCoords) {
    if (pt.lat < minLat) minLat = pt.lat
    if (pt.lat > maxLat) maxLat = pt.lat
    if (pt.lng < minLng) minLng = pt.lng
    if (pt.lng > maxLng) maxLng = pt.lng
  }

  const latSpan = maxLat - minLat
  const lngSpan = maxLng - minLng
  const padLat = Math.max(latSpan * 0.18, 0.00025)
  const padLng = Math.max(lngSpan * 0.18, 0.00025)
  minLat -= padLat
  maxLat += padLat
  minLng -= padLng
  maxLng += padLng

  const width = 320
  const svgHeight = 160
  const toX = (lng) => ((lng - minLng) / (maxLng - minLng || 1)) * width
  const toY = (lat) => svgHeight - ((lat - minLat) / (maxLat - minLat || 1)) * svgHeight

  const firstPt = validCoords[0]
  const lastPt = validCoords[validCoords.length - 1]

  return (
    <div
      style={{
        height,
        background: '#111114',
        border: '1px solid #303036',
        borderRadius: 12,
        position: 'relative',
        overflow: 'hidden'
      }}
    >
      {showGrid && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundImage: 'radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)',
            backgroundSize: '18px 18px',
            pointerEvents: 'none'
          }}
        />
      )}

      <svg
        viewBox={`0 0 ${width} ${svgHeight}`}
        preserveAspectRatio="none"
        style={{ width: '100%', height: '100%', display: 'block' }}
        aria-label={t('GPS route vector map')}
      >
        {segments.map((seg, sIdx) => {
          if (seg.length === 1) {
            return (
              <circle
                key={`seg_pt_${sIdx}`}
                cx={toX(seg[0].lng)}
                cy={toY(seg[0].lat)}
                r="3.5"
                fill="#FFFFFF"
              />
            )
          }
          const polyPts = seg.map(pt => `${toX(pt.lng)},${toY(pt.lat)}`).join(' ')
          return (
            <g key={`seg_${sIdx}`}>
              <polyline
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.92"
                points={polyPts}
              />
            </g>
          )
        })}

        {/* Dashed connector only to visually hint segment discontinuity without counting distance */}
        {segments.length > 1 && segments.map((seg, i) => {
          if (i === 0) return null
          const prevEnd = segments[i - 1][segments[i - 1].length - 1]
          const curStart = seg[0]
          return (
            <line
              key={`gap_${i}`}
              x1={toX(prevEnd.lng)}
              y1={toY(prevEnd.lat)}
              x2={toX(curStart.lng)}
              y2={toY(curStart.lat)}
              stroke="#71717A"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
          )
        })}

        {/* Start Marker */}
        <circle cx={toX(firstPt.lng)} cy={toY(firstPt.lat)} r="5" fill="#18181B" stroke="#FFFFFF" strokeWidth="2.5" />
        {/* End / Current Marker */}
        <circle cx={toX(lastPt.lng)} cy={toY(lastPt.lat)} r="5" fill="#FFFFFF" stroke="#09090B" strokeWidth="2" />
      </svg>

      <div
        style={{
          position: 'absolute',
          bottom: 7,
          right: 9,
          fontSize: 10,
          color: '#A1A1AA',
          background: 'rgba(9,9,11,0.78)',
          padding: '2px 7px',
          borderRadius: 6,
          border: '1px solid #27272A'
        }}
      >
        {validCoords.length} {t('pts')} · {segments.length} {segments.length === 1 ? t('segment') : t('segments')}
      </div>
    </div>
  )
}

function formatSecClock(totalSec) {
  const sec = Math.max(0, Math.round(Number(totalSec) || 0))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
}

function formatTimeIso(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  } catch {
    return String(iso)
  }
}

/**
 * Full cardio session detail & route viewer sheet modal.
 */
export function CardioRouteDetailModal({ session, onClose }) {
  if (!session) return null

  const coords = Array.isArray(session.coordinates) ? session.coordinates : []
  const pauses = Array.isArray(session.pauses) ? session.pauses : []
  const routeKm = coords.length >= 2 ? calculateExactRouteDistanceKm(coords) : null
  const distanceKm = session.distance_km != null ? Number(session.distance_km) : (routeKm ?? 0)
  const activeSec = session.active_duration_sec != null
    ? Number(session.active_duration_sec)
    : Math.round((Number(session.duration_min) || 0) * 60)
  const totalSec = session.total_elapsed_sec != null
    ? Number(session.total_elapsed_sec)
    : activeSec
  const avgSpeed = session.avg_speed_kmh != null
    ? Number(session.avg_speed_kmh)
    : (activeSec > 0 && distanceKm > 0 ? Math.round((distanceKm / (activeSec / 3600)) * 10) / 10 : 0)
  const pace = formatPace(distanceKm, activeSec)

  return (
    <div style={{ padding: '4px 0 18px', color: '#F5F5F5', maxWidth: 480, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#FFFFFF', textTransform: 'capitalize' }}>
            {session.activity_type || session.activity || 'GPS Cardio'} {t('Route Details')}
          </h3>
          <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 2 }}>
            {session.date || session.d} · {String(session.source || 'gps').toUpperCase()} · {session.status || 'completed'}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            className="iconbtn"
            onClick={onClose}
            aria-label={t('Close')}
            style={{ background: '#242429', border: '1px solid #303036', color: '#F5F5F5' }}
          >
            <Icon name="xmark" size={16} />
          </button>
        )}
      </div>

      {/* Offline Vector Route Map */}
      <div style={{ marginBottom: 14 }}>
        <CardioRouteSvg coordinates={coords} height={185} />
        <div style={{ fontSize: 10, color: '#9CA3AF', marginTop: 6, display: 'flex', justifyContent: 'space-between' }}>
          <span>{t('Vector route uses Start (ring) → Finish (solid)')}</span>
          {pauses.length > 0 && <span>{pauses.length} {t('pause break(s) excluded')}</span>}
        </div>
      </div>

      {/* Key Metrics */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 12 }}>
        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 8px', textAlign: 'center' }}>
          <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 700 }}>{t('Distance')}</div>
          <div style={{ fontSize: 16, fontWeight: 800, color: '#FFFFFF', marginTop: 3 }}>
            {Number.isFinite(distanceKm) ? distanceKm.toFixed(2) : '0.00'} <span style={{ fontSize: 10 }}>km</span>
          </div>
        </div>

        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 8px', textAlign: 'center' }}>
          <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 700 }}>{t('Active Time')}</div>
          <div style={{ fontSize: 16, fontWeight: 800, color: '#FFFFFF', marginTop: 3, fontVariantNumeric: 'tabular-nums' }}>
            {formatSecClock(activeSec)}
          </div>
        </div>

        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 8px', textAlign: 'center' }}>
          <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 700 }}>{t('Total Elapsed')}</div>
          <div style={{ fontSize: 16, fontWeight: 800, color: '#D4D4D8', marginTop: 3, fontVariantNumeric: 'tabular-nums' }}>
            {formatSecClock(totalSec)}
          </div>
        </div>

        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 8px', textAlign: 'center' }}>
          <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 700 }}>{t('Avg Speed')}</div>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#FFFFFF', marginTop: 3 }}>
            {avgSpeed > 0 ? `${avgSpeed.toFixed(1)} km/h` : '—'}
          </div>
        </div>

        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 8px', textAlign: 'center' }}>
          <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 700 }}>{t('Pace')}</div>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#FFFFFF', marginTop: 3 }}>
            {pace}
          </div>
        </div>

        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 8px', textAlign: 'center' }}>
          <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 700 }}>{t('Energy (Est.)')}</div>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#FFFFFF', marginTop: 3 }}>
            {session.calories_burned != null ? `${session.calories_burned} kcal` : '—'}
          </div>
        </div>
      </div>

      {/* Timestamps & Notes */}
      <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px', fontSize: 12, color: '#D4D4D8', display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: '#9CA3AF' }}>{t('Start Time')}:</span>
          <strong>{formatTimeIso(session.start_time || session.startTime || session.created_at)}</strong>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span style={{ color: '#9CA3AF' }}>{t('End Time')}:</span>
          <strong>{formatTimeIso(session.end_time || session.endTime || session.created_at)}</strong>
        </div>
        {session.notes && (
          <div style={{ marginTop: 4, paddingTop: 4, borderTop: '1px solid #27272A', color: '#A1A1AA' }}>
            {session.notes}
          </div>
        )}
      </div>
    </div>
  )
}
