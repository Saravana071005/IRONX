import { useState, useEffect } from 'react'
import Icon from './Icon.jsx'
import { t } from '../lib/i18n.js'
import { todayISO } from '../lib/format.js'
import {
  fetchDailyStepSummary,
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
  t: translate = t
}) {
  const [loading, setLoading] = useState(false)
  const [stepsData, setStepsData] = useState(initialStepsData || {
    steps: 0,
    distance_km: 0,
    active_energy_kcal: 0,
    source: 'none',
    synced_at: null
  })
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
        checkAppleHealthAuthorizationStatus().then(res => {
          setHealthStatus(getStoredAppleHealthStatus())
        })
      }
    })
  }, [])

  // Auto-fetch daily steps on mount and date change
  useEffect(() => {
    let mounted = true
    async function loadSteps() {
      setLoading(true)
      try {
        const res = await fetchDailyStepSummary(date)
        if (mounted && res && res.ok) {
          setStepsData(res)
        }
      } catch (e) {
      } finally {
        if (mounted) setLoading(false)
      }
    }
    loadSteps()
    return () => { mounted = false }
  }, [date])

  const handleSyncNow = async () => {
    setLoading(true)
    try {
      const res = await fetchDailyStepSummary(date)
      if (res && res.ok) {
        setStepsData(res)
        setHealthStatus(getStoredAppleHealthStatus())
      }
    } catch (e) {
    } finally {
      setLoading(false)
    }
  }

  const handleConnect = async () => {
    setLoading(true)
    try {
      const res = await requestAppleHealthPermissions()
      setHealthStatus(getStoredAppleHealthStatus())
      if (res?.success) {
        await handleSyncNow()
      }
    } finally {
      setLoading(false)
    }
  }

  const steps = Number(stepsData?.steps) || 0
  const distanceKm = Number(stepsData?.distance_km) || 0
  const calories = Number(stepsData?.active_energy_kcal) || 0
  const progressPct = Math.min(100, Math.round((steps / (stepGoal || 10000)) * 100))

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
        background: 'var(--surface, #141416)',
        borderRadius: 16,
        padding: '18px 20px',
        border: '1px solid var(--theme-accent-border, var(--borders, #303036))',
        boxShadow: 'var(--card-shadow, 0 4px 18px rgba(0,0,0,0.4))',
        marginBottom: 18
      }}
    >
      {/* Header Row: Title & Connection Status Badge */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: 'var(--surface-3, #27272A)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--theme-accent, #F5F5F5)'
            }}
          >
            <Icon name="figureRun" size={16} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--label, #FFFFFF)' }}>
              {translate('Daily Steps')}
            </h3>
            <div style={{ fontSize: 11, color: 'var(--label-2, #A1A1AA)', marginTop: 2 }}>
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
                color: 'var(--mint, #2EC4B6)',
                background: 'rgba(46, 196, 182, 0.12)',
                border: '1px solid rgba(46, 196, 182, 0.28)',
                padding: '3px 8px',
                borderRadius: 9999,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4
              }}
            >
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--mint, #2EC4B6)' }} />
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
                padding: '3px 8px',
                borderRadius: 9999,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4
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
                fontWeight: 700,
                color: 'var(--label, #FFFFFF)',
                background: 'var(--surface-2, #18181B)',
                border: '1px solid var(--borders, #303036)',
                padding: '4px 10px',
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
                color: 'var(--label-2, #A1A1AA)',
                background: 'var(--surface-2, #18181B)',
                border: '1px solid var(--borders, #303036)',
                padding: '3px 8px',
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

      {/* Main Steps Counter & Progress Display */}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 4, marginBottom: 8 }}>
        <span
          style={{
            fontSize: 34,
            fontWeight: 800,
            color: 'var(--label, #FFFFFF)',
            fontFamily: 'var(--font-heading, inherit)',
            letterSpacing: '-0.02em',
            lineHeight: 1
          }}
        >
          {steps.toLocaleString()}
        </span>
        <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--label-2, #A1A1AA)' }}>
          / {stepGoal.toLocaleString()} {translate('steps')}
        </span>
      </div>

      {steps === 0 && (
        <div style={{ fontSize: 11, color: 'var(--label-2, #A1A1AA)', marginBottom: 12 }}>
          {healthStatus?.connected || stepsData?.source === 'apple_health'
            ? translate('Waiting for Apple Health data')
            : healthStatus?.permission === 'denied'
              ? translate('HealthKit permission denied. Enable in iOS Settings > Health > Data Access > IRONX.')
              : availInfo.sensors?.isDesktop || availInfo.platform === 'desktop'
                ? translate('Apple Health is unavailable on this device.')
                : translate('Waiting for Apple Health data')}
        </div>
      )}

      {/* Progress Bar */}
      <div
        style={{
          width: '100%',
          height: 7,
          background: 'var(--surface-3, #27272A)',
          borderRadius: 9999,
          overflow: 'hidden',
          marginBottom: 16
        }}
      >
        <div
          style={{
            width: `${progressPct}%`,
            height: '100%',
            background: 'var(--theme-accent, #F5F5F5)',
            borderRadius: 9999,
            transition: 'width 0.4s ease'
          }}
        />
      </div>

      {/* Sub-Metrics Grid: Distance, Active Energy, Last Sync */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 10,
          background: 'var(--surface-2, #18181B)',
          borderRadius: 12,
          padding: '12px 14px',
          border: '1px solid var(--borders, #27272A)'
        }}
      >
        <div>
          <div style={{ fontSize: 11, color: 'var(--label-2, #A1A1AA)', marginBottom: 2 }}>
            {translate('Distance')}
          </div>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--label, #FFFFFF)' }}>
            {distanceKm > 0 ? `${distanceKm.toFixed(2)} km` : '—'}
          </div>
        </div>

        <div>
          <div style={{ fontSize: 11, color: 'var(--label-2, #A1A1AA)', marginBottom: 2 }}>
            {translate('Active Energy')}
          </div>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--label, #FFFFFF)' }}>
            {calories > 0 ? `${calories} kcal` : '—'}
          </div>
        </div>

        <div>
          <div style={{ fontSize: 11, color: 'var(--label-2, #A1A1AA)', marginBottom: 2 }}>
            {translate('Last Synced')}
          </div>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--label-2, #A1A1AA)' }}>
            {formatLastSync(stepsData?.synced_at)}
          </div>
        </div>
      </div>

      {/* Action Buttons: Sync Now & Start Dedicated Walk */}
      <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
        <button
          type="button"
          onClick={handleSyncNow}
          disabled={loading}
          style={{
            flex: 1,
            padding: '9px 14px',
            borderRadius: 10,
            background: 'var(--surface-2, #18181B)',
            border: '1px solid var(--borders, #303036)',
            color: 'var(--label, #FFFFFF)',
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

        <button
          type="button"
          onClick={onStartWalk}
          style={{
            flex: 1.2,
            padding: '9px 14px',
            borderRadius: 10,
            background: 'var(--label, #FFFFFF)',
            border: '1px solid var(--borders, #303036)',
            color: 'var(--bg, #09090B)',
            fontSize: 12,
            fontWeight: 800,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            boxShadow: 'var(--card-shadow)'
          }}
        >
          <Icon name="play" size={13} />
          <span>{translate('Start Dedicated Walk')}</span>
        </button>
      </div>
    </div>
  )
}
