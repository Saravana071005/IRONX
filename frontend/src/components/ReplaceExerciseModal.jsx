import { useState, useMemo, useEffect } from 'react'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'
import Media, { Thumb } from './Media.jsx'
import { Button } from './ui.jsx'
import { findReplacementExercises, ensureFullCatalogLoaded, EQUIPMENT_FILTERS } from '../lib/exerciseReplacement.js'

export default function ReplaceExerciseModal({
  open,
  entry,
  state,
  initialUnavailableEquipment = [],
  onSelectReplacement,
  onRestoreOriginal,
  onUnavailableChange,
  onClose
}) {
  const [query, setQuery] = useState('')
  const [availableEquipment, setAvailableEquipment] = useState([])
  const [unavailableEquipment, setUnavailableEquipment] = useState(initialUnavailableEquipment || [])
  const [expandedId, setExpandedId] = useState(null)
  const [catalogVersion, setCatalogVersion] = useState(0)

  // Reset modal transient search/available filter when opened for a different entry
  useEffect(() => {
    if (!open) return
    setQuery('')
    setAvailableEquipment([])
    setExpandedId(null)
    setUnavailableEquipment(Array.isArray(initialUnavailableEquipment) ? initialUnavailableEquipment : [])
    ensureFullCatalogLoaded().then(() => setCatalogVersion(v => v + 1)).catch(() => {})
  }, [open, entry?.id])

  // Escape key dismissal
  useEffect(() => {
    if (!open) return
    const onKeyDown = e => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const result = useMemo(() => {
    if (!open || !entry) return null
    const targetIdOrEx = entry.id || entry
    return findReplacementExercises(targetIdOrEx, {
      state,
      availableEquipment,
      unavailableEquipment,
      query,
      limit: 40
    })
  }, [open, entry, state, availableEquipment, unavailableEquipment, query, catalogVersion])

  if (!open || !entry || !result) return null

  const { originalMeta, availableEquipmentOptions, replacements, filteredOutByEquipmentCount, emptyReason } = result
  const hasBeenReplaced = !!(entry.plannedExerciseId && entry.plannedExerciseId !== entry.id)
  const doneSetsCount = Array.isArray(entry.sets) ? entry.sets.filter(s => s && s.done).length : 0

  const equipChips = Array.from(new Set([...availableEquipmentOptions, ...EQUIPMENT_FILTERS]))

  const toggleAvailableEq = eq => {
    setAvailableEquipment(prev => {
      const next = prev.includes(eq) ? prev.filter(x => x !== eq) : [...prev, eq]
      return next
    })
    // If the user explicitly asks to see this equipment as available, remove it from unavailable
    if (unavailableEquipment.includes(eq)) {
      const nextUnavail = unavailableEquipment.filter(x => x !== eq)
      setUnavailableEquipment(nextUnavail)
      onUnavailableChange?.(nextUnavail)
    }
  }

  const toggleUnavailableEq = eq => {
    const nextUnavail = unavailableEquipment.includes(eq)
      ? unavailableEquipment.filter(x => x !== eq)
      : [...unavailableEquipment, eq]
    setUnavailableEquipment(nextUnavail)
    onUnavailableChange?.(nextUnavail)
    // Remove from available selection if now marked unavailable
    if (!unavailableEquipment.includes(eq) && availableEquipment.includes(eq)) {
      setAvailableEquipment(prev => prev.filter(x => x !== eq))
    }
  }

  const resetAllFilters = () => {
    setQuery('')
    setAvailableEquipment([])
    setUnavailableEquipment([])
    onUnavailableChange?.([])
  }

  return (
    <div
      className="replace-exercise-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('Replace Exercise')}
      data-nodrag="true"
      data-no-tab-swipe="true"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(0, 0, 0, 0.72)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'calc(12px + var(--sat, 0px)) 12px calc(12px + var(--sab, 0px))'
      }}
    >
      <div
        className="card replace-exercise-modal"
        data-nodrag="true"
        data-no-tab-swipe="true"
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 560,
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          margin: 0,
          padding: 0,
          overflow: 'hidden',
          borderRadius: 18,
          background: 'var(--surface-1, #141417)',
          border: '1px solid var(--sep, rgba(255,255,255,0.12))',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)'
        }}
      >
        {/* Top Modal Header */}
        <div
          className="row between"
          style={{
            padding: '14px 16px',
            borderBottom: '1px solid var(--sep)',
            alignItems: 'center',
            flex: 'none'
          }}
        >
          <div className="row" style={{ gap: 10, alignItems: 'center', minWidth: 0 }}>
            <span
              className="lrow-i"
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                background: 'var(--surface-2)',
                color: 'var(--acc)',
                flex: 'none'
              }}
            >
              <Icon name="shuffle" />
            </span>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--label)' }}>
                {t('Replace Exercise')}
              </h3>
              <div className="small muted" style={{ fontSize: 11 }}>
                {t('Session-only swap · Your saved workout plan stays unchanged')}
              </div>
            </div>
          </div>
          <button type="button" className="iconbtn" aria-label={t('Close')} onClick={onClose}>
            <Icon name="xmark" />
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div
          style={{
            overflowY: 'auto',
            WebkitOverflowScrolling: 'touch',
            padding: '14px 16px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12
          }}
        >
          {/* Original / Current Exercise Info Banner */}
          <div
            style={{
              background: 'var(--surface-2)',
              border: '1px solid var(--sep)',
              borderRadius: 12,
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6
            }}
          >
            <div className="row between" style={{ alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--label-3)' }}>
                  {hasBeenReplaced ? t('Current Session Exercise') : t('Original Exercise')}
                </div>
                <div className="capitalize" style={{ fontSize: 16, fontWeight: 700, color: 'var(--label)', marginTop: 2 }}>
                  {originalMeta.name}
                </div>
              </div>

              {hasBeenReplaced && onRestoreOriginal && (
                <Button
                  size="xs"
                  variant="tinted"
                  icon="reset"
                  onClick={() => {
                    onRestoreOriginal()
                    onClose?.()
                  }}
                >
                  {t('Restore Original')}
                </Button>
              )}
            </div>

            {hasBeenReplaced && (
              <div style={{ fontSize: 12, color: 'var(--acc)', fontWeight: 600 }}>
                {t('Originally planned:')} <span className="capitalize">{entry.plannedExerciseName}</span>
              </div>
            )}

            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
              <span className="tag acc">
                {t('Target')}: {originalMeta.primaryMuscle}
              </span>
              <span className="tag">
                {t('Region')}: {originalMeta.muscleRegion}
              </span>
              <span className="tag">
                {t('Equipment')}: {originalMeta.equipment}
              </span>
            </div>

            {doneSetsCount > 0 && (
              <div
                style={{
                  marginTop: 4,
                  padding: '6px 10px',
                  borderRadius: 8,
                  background: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid var(--sep)',
                  fontSize: 11,
                  color: 'var(--label-2)',
                  lineHeight: 1.35
                }}
              >
                {t(
                  doneSetsCount === 1
                    ? '{0} completed set is already logged and will be kept safely under the current exercise.'
                    : '{0} completed sets are already logged and will be kept safely under the current exercise.',
                  doneSetsCount
                )}
              </div>
            )}
          </div>

          {/* Search Bar */}
          <div style={{ position: 'relative' }}>
            <span style={{ position: 'absolute', left: 12, top: 10, color: 'var(--label-3)' }}>
              <Icon name="search" size={16} />
            </span>
            <input
              type="search"
              className="field"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={t('Filter alternatives by name or equipment…')}
              style={{
                width: '100%',
                height: 38,
                paddingLeft: 36,
                paddingRight: query ? 34 : 12,
                borderRadius: 10,
                boxSizing: 'border-box',
                fontSize: 13
              }}
            />
            {query && (
              <button
                type="button"
                className="iconbtn"
                aria-label={t('Clear search')}
                style={{ position: 'absolute', right: 5, top: 5, width: 28, height: 28 }}
                onClick={() => setQuery('')}
              >
                <Icon name="xmark" size={13} />
              </button>
            )}
          </div>

          {/* Available Equipment Filter Chips */}
          <div>
            <div className="row between" style={{ alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--label-2)' }}>
                {t('Available Equipment')}
              </span>
              {(availableEquipment.length > 0 || unavailableEquipment.length > 0 || query) && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    color: 'var(--acc)',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {t('Reset Filters')}
                </button>
              )}
            </div>

            <div className="chips" style={{ margin: 0, gap: 6, flexWrap: 'nowrap', overflowX: 'auto', paddingBottom: 4 }}>
              <button
                type="button"
                className={'chip' + (availableEquipment.length === 0 ? ' on' : '')}
                onClick={() => setAvailableEquipment([])}
                style={{ fontSize: 12, whiteSpace: 'nowrap' }}
              >
                {t('All Equipment')}
              </button>
              {equipChips.map(eq => {
                const isSelected = availableEquipment.includes(eq)
                const isUnavail = unavailableEquipment.includes(eq)
                return (
                  <button
                    key={eq}
                    type="button"
                    className={'chip' + (isSelected ? ' on' : '')}
                    disabled={isUnavail}
                    onClick={() => toggleAvailableEq(eq)}
                    style={{
                      fontSize: 12,
                      whiteSpace: 'nowrap',
                      opacity: isUnavail ? 0.35 : 1,
                      textDecoration: isUnavail ? 'line-through' : 'none'
                    }}
                  >
                    {t(eq)}
                  </button>
                )
              })}
            </div>

            {/* Unavailable Equipment Toggles */}
            <div style={{ marginTop: 8 }}>
              <div className="row between" style={{ alignItems: 'center', marginBottom: 5 }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--label-3)' }}>
                  {t('Tap to mark equipment unavailable (hides matching exercises):')}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {EQUIPMENT_FILTERS.map(eq => {
                  const isUnavail = unavailableEquipment.includes(eq)
                  return (
                    <button
                      key={'unavail_' + eq}
                      type="button"
                      onClick={() => toggleUnavailableEq(eq)}
                      style={{
                        borderRadius: 9999,
                        padding: '3px 9px',
                        fontSize: 11,
                        fontWeight: isUnavail ? 700 : 500,
                        background: isUnavail ? 'rgba(239, 68, 68, 0.16)' : 'var(--surface-2)',
                        color: isUnavail ? 'var(--red, #f87171)' : 'var(--label-3)',
                        border: isUnavail ? '1px solid rgba(239, 68, 68, 0.45)' : '1px solid var(--sep)',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4
                      }}
                    >
                      {isUnavail && <Icon name="xmark" size={10} />}
                      <span>{t(eq)}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Results Count */}
          <div className="row between" style={{ alignItems: 'center', borderTop: '1px solid var(--sep)', paddingTop: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--label)' }}>
              {t('Suggested Alternatives')} ({replacements.length})
            </div>
            <div className="small muted" style={{ fontSize: 11 }}>
              {t('Sorted by muscle & movement match')}
            </div>
          </div>

          {/* Alternatives List or Empty States */}
          {replacements.length === 0 ? (
            <div
              style={{
                textAlign: 'center',
                padding: '28px 16px',
                background: 'var(--surface-2)',
                borderRadius: 12,
                border: '1px dashed var(--sep)'
              }}
            >
              <Icon name="dumbbell" size={24} style={{ color: 'var(--label-3)', marginBottom: 8 }} />
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--label)', marginBottom: 4 }}>
                {emptyReason === 'all_equipment_unavailable'
                  ? t('All matching equipment is filtered out')
                  : t('No suitable replacement found')}
              </div>
              <div className="small muted" style={{ fontSize: 12, lineHeight: 1.4, marginBottom: 12 }}>
                {emptyReason === 'all_equipment_unavailable'
                  ? t(
                      '{0} relevant exercises were excluded because their required equipment was filtered out or marked unavailable.',
                      filteredOutByEquipmentCount
                    )
                  : t('Try clearing your search or broadening your equipment filters.')}
              </div>
              <Button size="sm" variant="tinted" icon="reset" onClick={resetAllFilters}>
                {t('Reset Equipment Filters')}
              </Button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {replacements.map(item => {
                const { meta, tier, tierLabel, reason } = item
                const isExpanded = expandedId === meta.id
                const secondaryStr = meta.secondaryMuscles.length
                  ? meta.secondaryMuscles.join(', ')
                  : t('None')

                return (
                  <div
                    key={meta.id}
                    className="card"
                    style={{
                      margin: 0,
                      padding: '12px 14px',
                      borderRadius: 12,
                      background: 'var(--surface-2)',
                      border: tier === 1 ? '1px solid var(--acc-line, rgba(255,255,255,0.18))' : '1px solid var(--sep)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10
                    }}
                  >
                    <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                      <Thumb ex={meta.sourceEx} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="row between" style={{ gap: 6, alignItems: 'flex-start' }}>
                          <div className="capitalize" style={{ fontSize: 15, fontWeight: 700, color: 'var(--label)', lineHeight: 1.25 }}>
                            {meta.name}
                          </div>
                          <span
                            className={'tag ' + (tier === 1 ? 'acc' : '')}
                            style={{ fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap', flex: 'none' }}
                          >
                            {t(tierLabel)}
                          </span>
                        </div>

                        <div style={{ fontSize: 12, color: 'var(--label-2)', marginTop: 3, lineHeight: 1.35 }}>
                          {reason}
                        </div>

                        <div className="row" style={{ gap: 5, flexWrap: 'wrap', marginTop: 6 }}>
                          <span className="tag" style={{ fontSize: 10 }}>
                            {meta.equipmentRequired.map(eq => t(eq)).join(' + ')}
                          </span>
                          <span className="tag" style={{ fontSize: 10 }}>
                            {t('Primary')}: {meta.primaryMuscle} ({meta.muscleRegion})
                          </span>
                          <span className="tag" style={{ fontSize: 10 }}>
                            {t(meta.difficulty)}
                          </span>
                        </div>

                        <div style={{ fontSize: 11, color: 'var(--label-3)', marginTop: 4 }}>
                          {t('Secondary')}: {secondaryStr}
                        </div>
                      </div>
                    </div>

                    {/* Short Instructions Preview or Expandable Demo & Steps */}
                    {!isExpanded && meta.instructions.length > 0 && (
                      <div style={{ fontSize: 11, color: 'var(--label-2)', lineHeight: 1.35 }}>
                        {meta.instructions[0]}
                      </div>
                    )}

                    {isExpanded && (
                      <div
                        style={{
                          borderTop: '1px solid var(--sep)',
                          paddingTop: 10,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8
                        }}
                      >
                        {meta.media.type === 'video' ? (
                          <video
                            src={meta.media.src}
                            controls
                            muted
                            playsInline
                            style={{ width: '100%', maxHeight: 190, borderRadius: 10, background: '#000', objectFit: 'contain' }}
                          />
                        ) : meta.media.type === 'gif' || meta.media.type === 'image' ? (
                          <Media ex={meta.sourceEx} compact />
                        ) : (
                          <div
                            style={{
                              padding: '12px',
                              borderRadius: 10,
                              background: 'var(--surface-1)',
                              border: '1px dashed var(--sep)',
                              textAlign: 'center',
                              fontSize: 11,
                              color: 'var(--label-3)'
                            }}
                          >
                            {t('Demonstration media unavailable — follow the step-by-step guide below.')}
                          </div>
                        )}

                        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--label)' }}>
                          {t('Instructions')}
                        </div>
                        <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--label-2)', lineHeight: 1.45 }}>
                          {meta.instructions.map((step, i) => (
                            <li key={i} style={{ marginBottom: 3 }}>{step}</li>
                          ))}
                        </ol>
                      </div>
                    )}

                    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={isExpanded ? 'chevronUp' : 'info'}
                        onClick={() => setExpandedId(isExpanded ? null : meta.id)}
                        style={{ flex: 'none' }}
                      >
                        {isExpanded ? t('Hide Guide') : t('Guide & Demo')}
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        icon="check"
                        onClick={() => {
                          onSelectReplacement(item)
                          onClose?.()
                        }}
                        style={{ flex: 1 }}
                      >
                        {t('Select Replacement')}
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
