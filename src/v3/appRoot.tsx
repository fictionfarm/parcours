import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource-variable/newsreader/opsz.css'
import '@fontsource-variable/newsreader/opsz-italic.css'
import { startButtonMotion } from '@/v3/ui/buttonMotion'
import { App } from '@/v3/App'

let mounted = false
/** Renders the learning app into #root once. The skin is chosen by the caller before this runs. */
export function mountApp() {
  if (mounted) return
  mounted = true
  startButtonMotion()
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
}
