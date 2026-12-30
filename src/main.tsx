import '@/design-system/tokens/theme.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './components/organisms/ErrorBoundary'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="aplikasi">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
