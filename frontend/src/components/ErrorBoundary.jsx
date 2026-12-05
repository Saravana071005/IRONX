import { Component } from 'react'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'

/**
 * In-place React error boundary with transient retry and route-safe isolation.
 * Never traps the user inside a forced full-page reload loop; switching routes
 * or clicking "Try Again" clears transient errors while preserving workout state.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { failed: false, error: null }
  }

  static getDerivedStateFromError(error) {
    return { failed: true, error }
  }

  static getDerivedStateFromProps(props, state) {
    if (state.failed && props.resetKey !== undefined && props.resetKey !== state.lastResetKey) {
      return { failed: false, error: null, lastResetKey: props.resetKey }
    }
    if (props.resetKey !== undefined && props.resetKey !== state.lastResetKey) {
      return { lastResetKey: props.resetKey }
    }
    return null
  }

  componentDidCatch(err, info) {
    console.error('IRONX render error:', err, info)
  }

  render() {
    if (!this.state.failed) return this.props.children

    const active = useStore.getState().S?.active
    const msg = String(this.state.error?.message || '')
    const isNetworkOrChunk = /fetch|chunk|module|import|network|timeout/i.test(msg)

    return (
      <div className="narrow">
        <div className="empty" style={{ marginTop: '14vh' }}>
          <div className="ico"><Icon name="info" /></div>
          <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>
            {isNetworkOrChunk ? t('Connection hiccup loading this view') : t('Could not display this screen')}
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--label-2)' }}>
            {isNetworkOrChunk
              ? t('Check your internet connection and tap Try Again. Your local workout data is safe.')
              : t('An unexpected error occurred on this screen. Your data remains safe on this device.')}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Button
            variant="primary"
            icon="refresh"
            onClick={() => this.setState({ failed: false, error: null })}
          >
            {t('Try Again')}
          </Button>
          <Button
            variant="secondary"
            icon="house"
            onClick={() => {
              this.setState({ failed: false, error: null })
              if (typeof window !== 'undefined') window.location.hash = '#/home'
            }}
          >
            {t('Go to Home')}
          </Button>
          {active && (
            <Button
              variant="danger"
              icon="trash"
              onClick={() => {
                useStore.getState().update(s => { s.active = null })
                this.setState({ failed: false, error: null })
              }}
            >
              {t('Discard the running workout')}
            </Button>
          )}
        </div>
      </div>
    )
  }
}
