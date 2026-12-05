import { useMemo } from 'react'
import { t } from '../lib/i18n.js'
import { todayISO } from '../lib/format.js'
import { computeMuscleBalanceSummary } from '../lib/homeMuscleDashboard.js'

/**
 * Home page Muscle Training Balance card: 7-day completed-session frequency and recovery
 * windows for the six canonical muscle groups, computed only from saved workouts.
 */
export default function HomeMuscleDashboard({ S }) {
  const todayStr = useMemo(() => todayISO(), [])

  const balanceGroups = useMemo(
    () => computeMuscleBalanceSummary(S, todayStr),
    [S?.workouts, S?.customEx, todayStr]
  )

  const statusPillStyle = (status) => {
    if (status === 'completed' || status === 'Trained') {
      return {
        background: 'rgba(16, 185, 129, 0.16)',
        border: '1px solid rgba(52, 211, 153, 0.45)',
        color: '#6EE7B7'
      }
    }
    if (status === 'planned' || status === 'Recovery') {
      return {
        background: status === 'Recovery' ? 'rgba(245, 158, 11, 0.14)' : 'rgba(56, 189, 248, 0.14)',
        border: status === 'Recovery' ? '1px solid rgba(251, 191, 36, 0.36)' : '1px solid rgba(147, 197, 253, 0.4)',
        color: status === 'Recovery' ? '#FCD34D' : '#BAE6FD'
      }
    }
    if (status === 'Recently Trained') {
      return {
        background: 'rgba(255, 255, 255, 0.08)',
        border: '1px solid rgba(255, 255, 255, 0.16)',
        color: '#E4E4E7'
      }
    }
    return {
      background: 'rgba(255, 255, 255, 0.04)',
      border: '1px solid rgba(255, 255, 255, 0.1)',
      color: 'var(--label-2, #A1A1AA)'
    }
  }

  return (
    <div className="home-muscle-balance" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Compact Muscle Training Balance (6 Canonical Groups) */}
      <div
        className="muscle-training-balance-card"
        style={{
          borderRadius: 16,
          background: 'var(--surface-2, #151519)',
          border: '1px solid var(--borders, #2E2E35)',
          padding: '14px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--label, #F5F5F5)' }}>
              {t('Muscle Training Balance')}
            </div>
            <div style={{ fontSize: 11, color: 'var(--label-2, #A1A1AA)' }}>
              {t('7-day completed session frequency & recovery windows')}
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
            gap: 8
          }}
        >
          {balanceGroups.map(grp => (
            <div
              key={grp.key}
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid rgba(255,255,255,0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: 5
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--label, #FFFFFF)' }}>
                  {t(grp.label)}
                </span>
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 7px',
                    borderRadius: 9999,
                    ...statusPillStyle(grp.status)
                  }}
                >
                  {t(grp.status)}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--label-2, #A1A1AA)' }}>
                {grp.sessions7d} {grp.sessions7d === 1 ? t('session') : t('sessions')} · {grp.totalSets7d} {t('sets')} (7d)
              </div>
              <div style={{ fontSize: 10, color: '#71717A' }}>
                {grp.recoveryBlocked
                  ? t('Recovering — allow rest before retraining')
                  : grp.lastTrainedDate
                    ? `${t('Last')}: ${grp.lastTrainedDate}`
                    : t('Ready when scheduled')}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
