import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './App'
import { CognitoCustomer } from './customer/CognitoCustomer'
import { LocalCustomer } from './customer/LocalCustomer'
import { loadSignInConfig } from './customer/settings'
import './styles.css'

// The catalog rarely changes, so results stay fresh for 30 seconds without asking again.
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 2 } },
})

const root = document.getElementById('root')
if (!root) throw new Error('Root element #root not found')

// Without the settings the store still shows its products, and nobody can sign in.
async function withCustomer(app: ReactNode) {
  if (import.meta.env.DEV) return <LocalCustomer>{app}</LocalCustomer>
  const config = await loadSignInConfig()
  return config ? <CognitoCustomer config={config}>{app}</CognitoCustomer> : app
}

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>{await withCustomer(<App />)}</QueryClientProvider>
  </StrictMode>,
)
