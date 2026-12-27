import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { OidcClient } from 'oidc-client-ts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { App } from '@/App'
import { server } from '@/test/setup'

import { CognitoCustomer } from './CognitoCustomer'
import { loadSignInConfig, oidcSettings } from './settings'

const config = { clientId: 'store', issuer: 'https://issuer.example.com/pool', loginUrl: 'https://login.example.com' }

const base64Url = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '').replaceAll('+', '-').replaceAll('/', '_')

function idToken() {
  const now = Math.floor(Date.now() / 1000)
  const claims = { iss: config.issuer, aud: config.clientId, sub: '11aa', email: 'ada@example.com', iat: now, exp: now + 900 }
  return `${base64Url({ alg: 'RS256' })}.${base64Url(claims)}.signature`
}

/** Puts the browser where it is just after Cognito's page: back at the store, with a code. */
async function returnFromCognito(page: string) {
  // The library marks a sign-in that leaves the page as "si:r", and accepts no other here.
  const request = await new OidcClient(oidcSettings(config)).createSigninRequest({ state: page, request_type: 'si:r' })
  const sent = new URL(request.url)
  window.history.replaceState(null, '', `/?code=one-time&state=${sent.searchParams.get('state') ?? ''}`)
  return sent
}

function openStore() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CognitoCustomer config={config}>
        <App />
      </CognitoCustomer>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  server.use(http.get('/api/v1/products', () => HttpResponse.json([])))
})
afterEach(() => {
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  window.sessionStorage.clear()
})

it('asks Cognito for a code, with proof that only this page can use it', async () => {
  const sent = await returnFromCognito('/')

  expect(sent.origin + sent.pathname).toBe('https://login.example.com/oauth2/authorize')
  expect(Object.fromEntries(sent.searchParams)).toMatchObject({
    response_type: 'code',
    client_id: 'store',
    redirect_uri: `${window.location.origin}/`,
    scope: 'openid email',
    code_challenge_method: 'S256',
  })
})

it('finishes the sign-in, returns to the page, and sends the token to the API', async () => {
  let sent = new URLSearchParams()
  let authorization: string | null = null
  server.use(
    http.post('https://login.example.com/oauth2/token', async ({ request }) => {
      sent = new URLSearchParams(await request.text())
      return HttpResponse.json({ access_token: 'secret-access', refresh_token: 'secret-refresh', id_token: idToken(), token_type: 'Bearer', expires_in: 900 })
    }),
    http.get('/api/v1/orders', ({ request }) => {
      authorization = request.headers.get('Authorization')
      return HttpResponse.json([])
    }),
  )
  await returnFromCognito('/orders')

  openStore()

  expect(await screen.findByText('ada@example.com')).toBeInTheDocument()
  expect(await screen.findByText(/haven't ordered anything/)).toBeInTheDocument()
  expect(window.location.pathname + window.location.search).toBe('/orders')
  expect(authorization).toBe('Bearer secret-access')
  expect(sent.get('code')).toBe('one-time')
  expect(sent.get('code_verifier')).toMatch(/^.{43,128}$/)

  // A script that gets into the page must not find a token to take.
  const stored = JSON.stringify([Object.entries(window.sessionStorage), Object.entries(window.localStorage)])
  expect(stored).not.toContain('secret')
  expect(stored).not.toContain('ada@example.com')
})

it('says so when the sign-in does not work, and still shows the store', async () => {
  server.use(http.post('https://login.example.com/oauth2/token', () => HttpResponse.json({ error: 'invalid_grant' }, { status: 400 })))
  await returnFromCognito('/')

  openStore()

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn\'t sign you in')
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Products' })).toBeInTheDocument()
})

it('ignores a code that this browser did not ask for', async () => {
  window.history.replaceState(null, '', '/?code=somebody-elses&state=made-up')

  openStore()

  // No token request was expected, so one would fail this test.
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn\'t sign you in')
})

it('asks the customer to sign in before showing orders', async () => {
  window.history.replaceState(null, '', '/orders')

  openStore()

  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()
  await userEvent.setup().click(screen.getByRole('link', { name: 'NextAurora' }))
  expect(screen.getByRole('heading', { name: 'Products' })).toBeInTheDocument()
})

it('has no sign-in when the settings cannot be read', async () => {
  server.use(http.get('/config.json', () => new HttpResponse('<!doctype html>', { headers: { 'Content-Type': 'text/html' } })))
  expect(await loadSignInConfig()).toBeNull()

  server.use(http.get('/config.json', () => HttpResponse.json(config)))
  expect(await loadSignInConfig()).toEqual(config)
})

it('does not keep the page waiting for settings that never come', async () => {
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  const limit = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(20))
  server.use(http.get('/config.json', () => new Promise<never>(() => undefined)))

  expect(await loadSignInConfig()).toBeNull()
  expect(limit).toHaveBeenCalledWith(5_000)
})

it('still shows the products, without sign-in, in a browser that blocks storage', async () => {
  vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
    throw new DOMException('Access is denied for this document.', 'SecurityError')
  })
  const lamp = { id: 'lamp', name: 'Lamp', description: '', price: 20, currency: 'USD', category: 'Home', sellerId: 's', stockQuantity: 0, isAvailable: false }
  server.use(
    http.get('/config.json', () => HttpResponse.json(config)),
    http.get('/api/v1/products', () => HttpResponse.json([lamp])),
  )

  // Without settings, main.tsx shows the store without a customer.
  expect(await loadSignInConfig()).toBeNull()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <App />
    </QueryClientProvider>,
  )

  expect(await screen.findByText('Lamp')).toBeInTheDocument()
})
