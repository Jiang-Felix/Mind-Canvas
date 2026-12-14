import { Component, type ErrorInfo, type ReactNode } from 'react'

type Props = {
  children: ReactNode
}

type State = {
  error: Error | null
}

const UI_PREF_KEYS = [
  'mindcanvas.canvas',
  'mindcanvas.theme',
  'mindcanvas.drawerWidth',
  'mindcanvas.reviewSplit',
  'mindcanvas.reviewAutoFocus',
]

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('MindCanvas render error:', error, info.componentStack)
  }

  private reload = () => {
    window.location.reload()
  }

  private resetPrefsAndReload = () => {
    try {
      for (const key of UI_PREF_KEYS) localStorage.removeItem(key)
    } catch {
      /* ignore storage access failures */
    }
    window.location.reload()
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div
        role="alert"
        style={{
          minHeight: '100dvh',
          display: 'grid',
          placeItems: 'center',
          padding: '24px',
          background: 'var(--canvas, #f7f9fc)',
          color: 'var(--text, #162238)',
          fontFamily: "'Inter Variable', 'Microsoft YaHei UI', 'PingFang SC', sans-serif",
        }}
      >
        <div
          style={{
            width: 'min(540px, 100%)',
            padding: '24px 26px',
            borderRadius: '14px',
            background: 'var(--surface, #ffffff)',
            border: '1px solid var(--stroke, #e1e6ee)',
            boxShadow: '0 8px 30px rgba(20, 45, 85, 0.08)',
          }}
        >
          <h2 style={{ margin: '0 0 8px', fontSize: '19px', fontWeight: 680 }}>页面渲染遇到异常</h2>
          <p style={{ margin: '0 0 14px', fontSize: '13.5px', lineHeight: 1.65, color: 'var(--secondary, #475771)' }}>
            你的工作区文件（data/workspace.json）不会被破坏。可尝试刷新页面，或重启 <code>start.cmd</code>{' '}
            后强刷（Ctrl + Shift + R）。
          </p>
          <pre
            style={{
              margin: '0 0 18px',
              padding: '10px 12px',
              borderRadius: '8px',
              background: 'var(--hover, #f2f5f9)',
              border: '1px solid var(--stroke, #e1e6ee)',
              fontSize: '12px',
              lineHeight: 1.5,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              maxHeight: '180px',
              overflow: 'auto',
            }}
          >
            {error.message || String(error)}
          </pre>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            <button
              type="button"
              onClick={this.reload}
              style={{
                height: '36px',
                padding: '0 16px',
                borderRadius: '8px',
                border: '1px solid var(--primary, #2563eb)',
                background: 'var(--primary, #2563eb)',
                color: '#ffffff',
                fontSize: '13.5px',
                fontWeight: 560,
                cursor: 'pointer',
              }}
            >
              重新加载页面
            </button>
            <button
              type="button"
              onClick={this.resetPrefsAndReload}
              style={{
                height: '36px',
                padding: '0 14px',
                borderRadius: '8px',
                border: '1px solid var(--border, #ccd5e3)',
                background: 'var(--surface, #ffffff)',
                color: 'var(--text, #162238)',
                fontSize: '13.5px',
                fontWeight: 540,
                cursor: 'pointer',
              }}
            >
              重置界面偏好并重载
            </button>
          </div>
        </div>
      </div>
    )
  }
}
