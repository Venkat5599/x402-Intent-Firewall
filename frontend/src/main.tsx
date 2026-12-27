import React, { Suspense, lazy } from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'

// "/" is the landing page; the dashboard lives at /app. Each loads only its own code and styles.
const App = lazy(() => import('./App'))
const Landing = lazy(() => import('./landing/Landing'))
const onApp = window.location.pathname.replace(/\/+$/, '').startsWith('/app')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={null}>{onApp ? <App /> : <Landing />}</Suspense>
  </React.StrictMode>,
)
