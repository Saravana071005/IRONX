import { useState, useEffect, useCallback } from 'react'
import Icon from './Icon.jsx'
import { t } from '../lib/i18n.js'
import { todayISO } from '../lib/format.js'
import {
  APPLE_HEALTH_PERMISSIONS,
  fetchDailyStepSummary,
  fetchDailyStepsHistory,
  saveManualDailySteps,
  getStoredAppleHealthStatus,
  requestAppleHealthPermissions,
  checkAppleHealthAvailability,
  checkAppleHealthAuthorizationStatus,
  detectDeviceSensorCapabilities
} from '../lib/appleHealth.js'

export default function DailyStepsCard({
  onStartWalk,
  initialStepsData = null,
  stepGoal = 10000,
  date = todayISO(),
  onStepsUpdated,
  t: translate = t
}) {
  const [loading, setLoading] = useState(false)
  const [syncError, setSyncError] = useState(null)
  const [stepsData, setStepsData] = useState(initialStepsData || {
    steps: 0,
    distance_km: 0,
    active_energy_kcal: 0,
    source: 'none',
    synced_at: null
  })
  const [stepHistory, setStepHistory] = useState([])
  const [showManualSync, setShowManualSync] = useState(false)
  const [manualSteps, setManualSteps] = useState('')
  const [manualDistKm, setManualDistKm] = useState('')
  const [manualKcal, setManualKcal] = useState('')
  const [savingManual, setSavingManual] = useState(false)

  const [healthStatus, setHealthStatus] = useState(getStoredAppleHealthStatus())
  const [availInfo, setAvailInfo] = useState(() => {
    const sensors = detectDeviceSensorCapabilities()
    return {
      available: sensors.hasHealthKitBridge,
      platform: sensors.platform,
      sensors
    }
  })

  useEffect(() => {
    checkAppleHealthAvailability().then(info => {
      setAvailInfo(info)
      if (info.available) {
        checkAppleHealthAuthorizationStatus().then(() => {
          setHealthStatus(getStoredAppleHealthStatus())
        })
      }
    })
  }, [])

  const loadStepsAndHistory = useCallback(async () => {
    setLoading(true)
    setSyncError(null)
    try {
      const [res, histRes] = await Promise.all([
        fetchDailyStepSummary(date),
        fetchDailyStepsHistory(7)
      ])
      if (res && res.ok) {
        setStepsData(res)
      }
      if (histRes && histRes.ok && Array.isArray(histRes.history)) {
        setStepHistory(histRes.history)
      }
    } catch (e) {
      setSyncError(e.message || translate('Failed to sync daily steps'))
    } finally {
      setLoading(false)
    }
  }, [date, translate])

  useEffect(() => {
    loadStepsAndHistory()
  }, [loadStepsAndHistory])

  const handleSyncNow = async () => {
    if (loading) return
    await loadStepsAndHistory()
    setHealthStatus(getStoredAppleHealthStatus())
    if (onStepsUpdated) onStepsUpdated()
  }

  const handleConnect = async () => {
    if (loading) return
    setLoading(true)
    setSyncError(null)
    try {
      const res = await requestAppleHealthPermissions()
      setHealthStatus(getStoredAppleHealthStatus())
      if (res?.success) {
        await handleSyncNow()
      } else if (res?.error) {
        setSyncError(res.error)
      }
    } finally {
      setLoading(false)
    }
  }

  const handleSaveManualSteps = async (e) => {
    e?.preventDefault()
    const cleanSteps = parseInt(manualSteps, 10)
    if (isNaN(cleanSteps) || cleanSteps < 0 || cleanSteps > 200000) {
      setSyncError(translate('Please enter a valid verified step count (0 – 200,000).'))
      return
    }
    setSavingManual(true)
    setSyncError(null)
    try {
      const res = await saveManualDailySteps({
        date,
        steps: cleanSteps,
        distance_km: manualDistKm !== '' ? Number(manualDistKm) : null,
        active_energy_kcal: manualKcal !== '' ? Number(manualKcal) : null,
        source: 'manual_import'
      })
      if (res?.ok && res.data) {
        setStepsData({
          ok: true,
          steps: res.data.steps,
          distance_km: res.data.distance_km || 0,
          active_energy_kcal: res.data.active_energy_kcal || 0,
          source: res.data.source || 'manual_import',
          synced_at: res.data.synced_at
        })
        setShowManualSync(false)
        setManualSteps('')
        setManualDistKm('')
        setManualKcal('')
        const histRes = await fetchDailyStepsHistory(7)
        if (histRes?.ok) setStepHistory(histRes.history)
        if (onStepsUpdated) onStepsUpdated()
      } else {
        setSyncError(res?.error || translate('Failed to save manual step import'))
      }
    } catch (err) {
      setSyncError(err.message || translate('Error saving step entry'))
    } finally {
      setSavingManual(false)
    }
  }

  const steps = Number(stepsData?.steps) || 0
  const distanceKm = Number(stepsData?.distance_km) || 0
  const calories = Number(stepsData?.active_energy_kcal) || 0
  const progressPct = Math.min(100, Math.round((steps / (stepGoal || 10000)) * 100))

  const getSourceLabel = (src) => {
    if (!src || src === 'none') return translate('Source: No Data Synced')
    if (src === 'apple_health') return translate('Source: Apple Health (HealthKit)')
    if (src === 'manual_import' || src === 'manual') return translate('Source: Manual Import (Verified)')
    if (src === 'apple_health_export') return translate('Source: Apple Health Export')
    return `${translate('Source')}: ${src}`
  }

  const formatLastSync = (syncedAt) => {
    if (!syncedAt) return translate('Not synced yet')
    try {
      const d = new Date(syncedAt)
      const now = new Date()
      const diffMins = Math.round((now - d) / 60000)
      if (diffMins < 1) return translate('Just now')
      if (diffMins < 60) return `${diffMins} ${translate('min ago')}`
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    } catch (e) {
      return translate('Recently')
    }
  }

  return (
    <div
      className="card daily-steps-card"
      style={{
        background: '#1C1C20',
        borderRadius: 16,
        padding: '18px 18px',
        border: '1px solid #303036',
        marginBottom: 16
      }}
    >
      {/* Header Row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              background: '#242429',
              border: '1px solid #303036',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#F5F5F5'
            }}
          >
            <Icon name="figureRun" size={16} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#F5F5F5' }}>
              {translate('Daily Steps')}
            </h3>
            <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
              {translate('Apple Health Automatic Step Tracking')}
            </div>
          </div>
        </div>

        {/* Status Pill */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {healthStatus?.connected || stepsData?.source === 'apple_health' ? (
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: '#09090B',
                background: '#F5F5F5',
                border: '1px solid #F5F5F5',
                padding: '3px 10px',
                borderRadius: 9999,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5
              }}
            >
              {translate('Connected ✓')}
            </span>
          ) : healthStatus?.permission === 'denied' ? (
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: '#EF4444',
                background: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.28)',
                padding: '3px 10px',
                borderRadius: 9999
              }}
              title={translate('Enable in iOS Settings > Health > Data Access & Devices > IRONX')}
            >
              {translate('Permission Denied')}
            </span>
          ) : availInfo.available ? (
            <button
              type="button"
              onClick={handleConnect}
              disabled={loading}
              style={{
                fontSize: 11,
                fontWeight: 800,
                color: '#09090B',
                background: '#F5F5F5',
                border: 'none',
                padding: '5px 12px',
                borderRadius: 9999,
                cursor: 'pointer'
              }}
            >
              {translate('Connect Apple Health')}
            </button>
          ) : (
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: '#A1A1AA',
                background: '#242429',
                border: '1px solid #303036',
                padding: '4px 10px',
                borderRadius: 9999
              }}
            >
              {availInfo.sensors?.isDesktop || availInfo.platform === 'desktop'
                ? translate('Desktop (Unavailable)')
                : availInfo.platform === 'ios_web'
                  ? translate('Requires iOS App')
                  : translate('Apple Health')}
            </span>
          )}
        </div>
      </div>

      {/* Main Steps Counter + Source Badge */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, marginTop: 4, marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span
            style={{
              fontSize: 34,
              fontWeight: 800,
              color: '#FFFFFF',
              fontFamily: 'var(--font-heading, inherit)',
              letterSpacing: '-0.02em',
              lineHeight: 1,
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            {steps.toLocaleString()}
          </span>
          <span style={{ fontSize: 13, fontWeight: 600, color: '#A1A1AA' }}>
            / {stepGoal.toLocaleString()} {translate('steps')}
          </span>
        </div>

        <span style={{
          fontSize: 10,
          fontWeight: 700,
          color: '#A1A1AA',
          background: '#242429',
          border: '1px solid #303036',
          padding: '2px 8px',
          borderRadius: 6
        }}>
          {getSourceLabel(stepsData?.source)}
        </span>
      </div>

      {/* Honest Device Explanation when 0 steps / Web Safari */}
      {steps === 0 && (
        <div style={{ fontSize: 11, color: '#A1A1AA', marginBottom: 12, lineHeight: 1.45 }}>
          {healthStatus?.connected || stepsData?.source === 'apple_health'
            ? translate('Waiting for Apple Health data')
            : healthStatus?.permission === 'denied'
              ? translate('HealthKit permission denied. Enable Step Count, Distance, Active Energy & Workouts in iOS Settings > Health > Data Access.')
              : availInfo.sensors?.isDesktop || availInfo.platform === 'desktop'
                ? translate('Apple Health is unavailable on this device.')
                : translate('Waiting for Apple Health data — direct HealthKit access requires the native iOS app; or use Manual Step Sync below.')}
        </div>
      )}

      {syncError && (
        <div style={{
          fontSize: 12,
          color: '#EF4444',
          background: 'rgba(239, 68, 68, 0.1)',
          border: '1px solid rgba(239, 68, 68, 0.28)',
          padding: '8px 10px',
          borderRadius: 10,
          marginBottom: 12
        }}>
          {syncError}
        </div>
      )}

      {/* Monochrome Progress Bar */}
      <div
        style={{
          width: '100%',
          height: 6,
          background: '#2E2E36',
          borderRadius: 9999,
          overflow: 'hidden',
          marginBottom: 14
        }}
      >
        <div
          style={{
            width: `${progressPct}%`,
            height: '100%',
            background: '#F5F5F5',
            borderRadius: 9999,
            transition: 'width 0.35s ease'
          }}
        />
      </div>

      {/* Sub-Metrics Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 8,
          background: '#242429',
          borderRadius: 12,
          padding: '10px 12px',
          border: '1px solid #303036'
        }}
      >
        <div>
          <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>
            {translate('Distance')}
          </div>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#F5F5F5', fontVariantNumeric: 'tabular-nums' }}>
            {distanceKm > 0 ? `${distanceKm.toFixed(2)} km` : '—'}
          </div>
        </div>

        <div>
          <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>
            {translate('Active Energy')}
          </div>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#F5F5F5', fontVariantNumeric: 'tabular-nums' }}>
            {calories > 0 ? `${calories} kcal` : '—'}
          </div>
        </div>

        <div>
          <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>
            {translate('Last Synced')}
          </div>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#A1A1AA' }}>
            {formatLastSync(stepsData?.synced_at)}
          </div>
        </div>
      </div>

      {/* Authorized Permissions Scope Strip */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 10 }}>
        {APPLE_HEALTH_PERMISSIONS.map(p => (
          <span key={p.id} style={{
            fontSize: 10,
            color: '#9CA3AF',
            background: '#111114',
            border: '1px solid #242429',
            borderRadius: 6,
            padding: '2px 7px'
          }}>
            {p.name}
          </span>
        ))}
      </div>

      {/* Action Buttons */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
        <button
          type="button"
          onClick={handleSyncNow}
          disabled={loading}
          style={{
            flex: 1,
            minWidth: 120,
            minHeight: 40,
            padding: '8px 12px',
            borderRadius: 10,
            background: '#242429',
            border: '1px solid #303036',
            color: '#F5F5F5',
            fontSize: 12,
            fontWeight: 700,
            cursor: loading ? 'not-allowed' : 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6
          }}
        >
          <Icon name="refresh" size={13} />
          <span>{loading ? translate('Syncing...') : translate('Sync Apple Health')}</span>
        </button>

        {!availInfo.available && (
          <button
            type="button"
            onClick={() => setShowManualSync(v => !v)}
            style={{
              flex: 1,
              minWidth: 120,
              minHeight: 40,
              padding: '8px 12px',
              borderRadius: 10,
              background: showManualSync ? '#2E2E36' : '#242429',
              border: '1px solid #414149',
              color: '#F5F5F5',
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6
            }}
          >
            <Icon name="plus" size={13} />
            <span>{translate('Manual Step Sync')}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onStartWalk}
          style={{
            flex: 1.2,
            minWidth: 140,
            minHeight: 40,
            padding: '8px 12px',
            borderRadius: 10,
            background: '#F5F5F5',
            border: '1px solid #F5F5F5',
            color: '#09090B',
            fontSize: 12,
            fontWeight: 800,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6
          }}
        >
          <Icon name="play" size={13} />
          <span>{translate('Start Dedicated Walk')}</span>
        </button>
      </div>

      {/* Option B: Manual Verified Step Import Drawer */}
      {showManualSync && (
        <form
          onSubmit={handleSaveManualSteps}
          style={{
            marginTop: 12,
            padding: '12px',
            background: '#111114',
            border: '1px solid #303036',
            borderRadius: 12
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: '#F5F5F5', marginBottom: 4 }}>
            {translate('Manual Apple Health Import ({0})', date)}
          </div>
          <div style={{ fontSize: 11, color: '#9CA3AF', marginBottom: 10 }}>
            {translate('Enter verified step count from iPhone Health app. Stored explicitly as Manual Import.')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 10 }}>
            <input
              type="number"
              min="0"
              placeholder={translate('Steps *')}
              value={manualSteps}
              onChange={e => setManualSteps(e.target.value)}
              style={{ padding: '8px 10px', borderRadius: 8, fontSize: 13, fontWeight: 600 }}
              required
            />
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder={translate('Dist (km)')}
              value={manualDistKm}
              onChange={e => setManualDistKm(e.target.value)}
              style={{ padding: '8px 10px', borderRadius: 8, fontSize: 13 }}
            />
            <input
              type="number"
              min="0"
              placeholder={translate('Energy kcal')}
              value={manualKcal}
              onChange={e => setManualKcal(e.target.value)}
              style={{ padding: '8px 10px', borderRadius: 8, fontSize: 13 }}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={() => setShowManualSync(false)}
              style={{ padding: '7px 12px', borderRadius: 8, background: '#242429', border: '1px solid #303036', color: '#A1A1AA', fontSize: 12, fontWeight: 600 }}
            >
              {translate('Cancel')}
            </button>
            <button
              type="submit"
              disabled={savingManual}
              style={{ padding: '7px 14px', borderRadius: 8, background: '#F5F5F5', border: 'none', color: '#09090B', fontSize: 12, fontWeight: 800 }}
            >
              {savingManual ? translate('Saving...') : translate('Save Verified Steps')}
            </button>
          </div>
        </form>
      )}

      {/* Historical Daily Step Records */}
      {stepHistory.length > 0 && (
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #303036' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#9CA3AF', textTransform: 'uppercase', marginBottom: 8 }}>
            {translate('Recent Daily Steps History')}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {stepHistory.slice(0, 5).map((h, idx) => (
              <div key={h.date || idx} style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: 12,
                padding: '6px 10px',
                borderRadius: 8,
                background: '#242429',
                border: '1px solid #303036'
              }}>
                <div>
                  <strong style={{ color: '#F5F5F5' }}>{h.date}</strong>
                  <span style={{ marginLeft: 8, fontSize: 10, color: '#9CA3AF' }}>
                    ({h.source === 'apple_health' ? 'Apple Health' : (h.source || 'manual')})
                  </span>
                </div>
                <div style={{ fontWeight: 700, color: '#FFFFFF', fontVariantNumeric: 'tabular-nums' }}>
                  {Number(h.steps || 0).toLocaleString()} {translate('steps')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
