import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ReactFlowProvider } from '@xyflow/react'
import '@fontsource-variable/inter/index.css'
import '@xyflow/react/dist/style.css'
import './style.css'
import App from './App'
import { ErrorBoundary } from './ErrorBoundary'

// Recover once automatically if a dev/rebuild chunk hash went stale.
const preloadKey = 'mindcanvas.preloadReloaded'
window.addEventListener('vite:preloadError', (event) => {
  try {
    if (!sessionStorage.getItem(preloadKey)) {
      sessionStorage.setItem(preloadKey, '1')
      event.preventDefault()
      window.location.reload()
    }
  } catch {
    /* ignore storage errors */
  }
})
window.setTimeout(() => {
  try {
    sessionStorage.removeItem(preloadKey)
  } catch {
    /* ignore storage errors */
  }
}, 10000)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <ReactFlowProvider>
        <App />
      </ReactFlowProvider>
    </ErrorBoundary>
  </StrictMode>,
)
