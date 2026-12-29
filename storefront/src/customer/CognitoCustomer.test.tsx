import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { OidcClient, UserManager } from 'oidc-client-ts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { App } from '@/App'
import { recordSessionEvents } from '@/test/sessionEvents'
import { server } from '@/test/setup'

import { CognitoCustomer } from './CognitoCustomer'
import { loadSignInConfig, oidcSettings } from './settings'

const config = { clientId: 'store', issuer: 'https://issuer.example.com/pool', loginUrl: 'https://login.example.com' }

const base64Url = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '').replaceAll('+', '-').replaceAll('/', '_')

/** When the customer signed in, and when they loaded the page again. Cognito's own times. */
const signedInAt = 1798385340
const reloadedAt = 1798385412

function idToken(authTime = signedInAt) {
  const now = Math.floor(Date.now() / 1000)
  const claims = { iss: config.issuer, aud: config.clientId, sub: '11aa', email: 'ada@example.com', iat: now, exp: now + 900, auth_time: authTime }
  return `${base64Url({ alg: 'RS256' })}.${base64Url(claims)}.signature`
}

/** Puts the browser where it is just after Cognito's page: back at the store, with a code. */
const returnFromCognito = (page: string) => returnWith({ page, isReload: false })

async function returnWith(state: unknown) {
  // The library marks a sign-in that leaves the page as "si:r", and accepts no other here.
  const request = await new OidcClient(oidcSettings(config)).createSigninRequest({ state, request_type: 'si:r' })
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

/** Watches where the page sends the browser. A test cannot really leave. */
function watchLeaving() {
  const { href, origin, pathname, search } = window.location
  const assign = vi.fn<(address: string) => void>()
  vi.spyOn(window, 'location', 'get').mockReturnValue({ href, origin, pathname, search, assign } as unknown as Location)
  return assign
}

let events: ReturnType<typeof recordSessionEvents>
let revoked: Record<string, string>[]

beforeEach(() => {
  // A clock for each test, which stops with it. The library keeps renewing for as long as its timers run, so a
  // customer from one test would otherwise turn up in the next.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], shouldAdvanceTime: true })
  events = recordSessionEvents()
  revoked = []
  server.use(
    http.get('/api/v1/products', () => HttpResponse.json([])),
    http.post('https://login.example.com/oauth2/revoke', async ({ request }) => {
      revoked.push(Object.fromEntries(new URLSearchParams(await request.text())))
      return new HttpResponse(null, { status: 200 })
    }),
  )
})
afterEach(() => {
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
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
  let session: string | null = null
  server.use(
    http.post('https://login.example.com/oauth2/token', async ({ request }) => {
      sent = new URLSearchParams(await request.text())
      return HttpResponse.json({ access_token: 'secret-access', refresh_token: 'secret-refresh', id_token: idToken(), token_type: 'Bearer', expires_in: 900 })
    }),
    http.get('/api/v1/orders', ({ request }) => {
      authorization = request.headers.get('Authorization')
      session = request.headers.get('Session-Started')
      return HttpResponse.json([])
    }),
  )
  await returnFromCognito('/orders')

  openStore()

  expect(await screen.findByText('ada@example.com')).toBeInTheDocument()
  expect(await screen.findByText(/haven't ordered anything/)).toBeInTheDocument()
  expect(window.location.pathname + window.location.search).toBe('/orders')
  expect(authorization).toBe('Bearer secret-access')
  expect(session).toBe(String(signedInAt))
  expect(sent.get('code')).toBe('one-time')
  expect(sent.get('code_verifier')).toMatch(/^.{43,128}$/)
  expect(events).toEqual([{ kind: 'signedIn', token: 'Bearer secret-access', session: String(signedInAt) }])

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
  // The code works once. Left in the address, loading the page again would fail too. React takes it out just
  // after it has drawn the message.
  await waitFor(() => { expect(window.location.pathname + window.location.search).toBe('/') })
})

it('ignores a code that this browser did not ask for', async () => {
  window.history.replaceState(null, '', '/?code=somebody-elses&state=made-up')

  openStore()

  // No token request was expected, so one would fail this test.
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn\'t sign you in')
  await waitFor(() => { expect(window.location.search).toBe('') })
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

/** Signs in and opens the orders. The API here refuses a token after 15 minutes, as the real one does. */
async function openOrders() {
  const cognito = { answer: 'yes' as 'yes' | 'refused' | 'no network', renewals: 0 }
  const goodUntil = new Map<string | null, number>()
  server.use(
    http.post('https://login.example.com/oauth2/token', async ({ request }) => {
      const sent = new URLSearchParams(await request.text())
      if (sent.get('grant_type') === 'refresh_token') {
        expect(sent.get('refresh_token')).toBe('the-refresh-token')
        if (cognito.answer === 'no network') return HttpResponse.error()
        if (cognito.answer === 'refused') return HttpResponse.json({ error: 'invalid_grant' }, { status: 400 })
        cognito.renewals += 1
      }
      const token = `token-${String(cognito.renewals)}`
      goodUntil.set(`Bearer ${token}`, Date.now() + 15 * minutes)
      return HttpResponse.json({ access_token: token, refresh_token: 'the-refresh-token', id_token: idToken(), token_type: 'Bearer', expires_in: 900 })
    }),
    http.get('/api/v1/orders', ({ request }) => {
      const isGood = Date.now() < (goodUntil.get(request.headers.get('Authorization')) ?? 0)
      return isGood ? HttpResponse.json([]) : HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })
    }),
  )
  await returnFromCognito('/orders')
  openStore()
  await screen.findByText(/haven't ordered anything/)
  return cognito
}

const minutes = 60_000

const wait = (time: number) => act(() => vi.advanceTimersByTimeAsync(time))

/** Time passes, but no timer goes off until the laptop is open again. */
const sleep = (time: number) => vi.setSystemTime(Date.now() + time)

async function openOrdersAgain() {
  const user = userEvent.setup()
  await user.click(screen.getByRole('link', { name: 'NextAurora' }))
  await user.click(screen.getByRole('link', { name: 'Your orders' }))
}

it('stays in the same session after every reload, until the customer signs out', async () => {
  await openOrders()
  server.use(
    http.post('https://login.example.com/oauth2/token', () =>
      HttpResponse.json({ access_token: 'a', id_token: idToken(reloadedAt), token_type: 'Bearer', expires_in: 900 }),
    ),
    http.get('/api/v1/orders', () => HttpResponse.json([])),
  )

  for (let i = 0; i < 2; i++) {
    const goTo = reload()
    const trip = goTo.mock.calls[0]?.[0]?.state
    goTo.mockRestore()
    cleanup()
    await returnWith(trip)
    openStore()
    expect(await screen.findByText('ada@example.com')).toBeInTheDocument()
  }
  expect(window.location.pathname).toBe('/orders')
  watchLeaving()
  await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }))

  await vi.waitFor(() => {
    expect(events.map((e) => e.kind)).toEqual(['signedIn', 'cameBack', 'cameBack', 'signedOut'])
  })
  expect(new Set(events.map((e) => e.session))).toEqual(new Set([String(signedInAt)]))
})

it('still finds the page for somebody who left for Cognito before the store was updated', async () => {
  server.use(
    http.post('https://login.example.com/oauth2/token', () =>
      HttpResponse.json({ access_token: 'a', id_token: idToken(), token_type: 'Bearer', expires_in: 900 }),
    ),
  )
  await returnWith('/privacy')

  openStore()

  expect(await screen.findByText('ada@example.com')).toBeInTheDocument()
  expect(window.location.pathname).toBe('/privacy')
  await vi.waitFor(() => {
    expect(events.map((e) => e.kind)).toEqual(['signedIn'])
  })
})

it('renews the token before it runs out', async () => {
  const cognito = await openOrders()

  await wait(13 * minutes)
  expect(cognito.renewals).toBe(0)
  await wait(1.5 * minutes)
  expect(cognito.renewals).toBe(1)

  await wait(10 * minutes)
  await openOrdersAgain()
  expect(await screen.findByText(/haven't ordered anything/)).toBeInTheDocument()
  expect(screen.getByText('ada@example.com')).toBeInTheDocument()
  expect(cognito.renewals).toBe(1)
  // A new token is not a new sign-in.
  expect(events.map((e) => e.kind)).toEqual(['signedIn'])
})

it('keeps the customer signed in when the network was gone at the time to renew', async () => {
  const cognito = await openOrders()

  cognito.answer = 'no network'
  await wait(20 * minutes)
  expect(cognito.renewals).toBe(0)

  cognito.answer = 'yes'
  await openOrdersAgain()
  expect(await screen.findByText(/haven't ordered anything/)).toBeInTheDocument()
  await vi.waitFor(() => {
    expect(cognito.renewals).toBe(1)
  })
  expect(screen.getByText('ada@example.com')).toBeInTheDocument()
})

it('does not send a token that ran out while the laptop was asleep', async () => {
  const cognito = await openOrders()
  const refused = vi.fn()
  server.events.on('response:mocked', ({ response }) => {
    if (response.status === 401) refused()
  })

  sleep(60 * minutes)
  await openOrdersAgain()

  await vi.waitFor(() => {
    expect(cognito.renewals).toBeGreaterThan(0)
  })
  expect(await screen.findByText(/haven't ordered anything/)).toBeInTheDocument()
  expect(refused).not.toHaveBeenCalled()
})

it('keeps the customer signed in when the network is not back yet after the laptop was asleep', async () => {
  const cognito = await openOrders()

  sleep(60 * minutes)
  cognito.answer = 'no network'
  await openOrdersAgain()

  // The store asks two more times, a second and then two seconds later.
  expect(await screen.findByRole('alert', undefined, { timeout: 5_000 })).toHaveTextContent('Couldn\'t check for changes')
  expect(screen.getByText('ada@example.com')).toBeInTheDocument()
})

it('does not call it a failed sign-in when Cognito stops renewing in an open tab', async () => {
  const cognito = await openOrders()

  // After 8 hours. The library asks first, a minute before the token runs out, and nobody clicks until later.
  cognito.answer = 'refused'
  await wait(20 * minutes)
  await openOrdersAgain()

  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()
  expect(screen.queryByText('ada@example.com')).not.toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('asks the customer to sign in again when Cognito refuses to renew', async () => {
  const cognito = await openOrders()

  cognito.answer = 'refused'
  sleep(9 * 60 * minutes)
  await openOrdersAgain()

  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()
  expect(screen.queryByText('ada@example.com')).not.toBeInTheDocument()
})

it('says that an order was not confirmed when Cognito refuses to renew the token for it', async () => {
  const cognito = await openOrders()
  const lamp = { id: 'lamp', name: 'Lamp', description: '', price: 20, currency: 'USD', category: 'Home', sellerId: 's', stockQuantity: 3, isAvailable: true }
  server.use(http.get('/api/v1/products', () => HttpResponse.json([lamp])))
  const user = userEvent.setup()
  await user.click(screen.getByRole('link', { name: 'NextAurora' }))
  const button = await screen.findByRole('button', { name: 'Order one Lamp' })

  cognito.answer = 'refused'
  sleep(9 * 60 * minutes)
  await user.click(button)

  expect(await screen.findByRole('alert')).toHaveTextContent('signed out before the order was confirmed')
  expect(screen.getByRole('button', { name: 'Sign in to order' })).toHaveFocus()
})

it('says that a cancellation was not confirmed when Cognito refuses to renew the token for it', async () => {
  const cognito = await openOrders()
  const order = { id: 'o1', placedAt: '2026-12-26T12:00:00Z', cancelledAt: null, total: 20, currency: 'USD', lines: [] }
  server.use(http.get('/api/v1/orders', () => HttpResponse.json([order])))
  const user = userEvent.setup()
  await openOrdersAgain()
  await user.click(await screen.findByRole('button', { name: 'Cancel order' }))

  cognito.answer = 'refused'
  sleep(9 * 60 * minutes)
  await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('signed out before the cancellation was confirmed')
  expect(screen.getByText(/to see your orders/)).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Your orders' })).toHaveFocus()
})

/** Loads the page again. The browser cannot really leave a test, so this returns where it would have gone. */
function reload() {
  cleanup()
  const goTo = vi.spyOn(UserManager.prototype, 'signinRedirect').mockResolvedValue()
  openStore()
  return goTo
}

it('asks Cognito for the customer after a reload, without showing a page', async () => {
  await openOrders()

  const goTo = reload()

  expect(goTo).toHaveBeenCalledExactlyOnceWith({ prompt: 'none', state: { page: '/orders', isReload: true, sessionStart: String(signedInAt) }, redirectMethod: 'replace' })
  expect(screen.getByText('Signing in…')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument()

  // Were Cognito's answer lost, the next load must not try again and again.
  cleanup()
  openStore()
  expect(goTo).toHaveBeenCalledOnce()
  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()
})

it('remembers which page a visitor signs in from', async () => {
  window.history.replaceState(null, '', '/orders')
  const goTo = reload()

  await userEvent.setup().click(await within(screen.getByRole('navigation')).findByRole('button', { name: 'Sign in' }))

  expect(goTo).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ state: { page: '/orders', isReload: false } }))
})

it('lets the customer sign in when the page cannot get to Cognito after a reload', async () => {
  await openOrders()
  cleanup()
  vi.spyOn(UserManager.prototype, 'signinRedirect').mockRejectedValue(new Error('No network'))

  openStore()

  // Without this, the page would say "Signing in…" for ever.
  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()
})

it('lets the customer sign in when Cognito has forgotten them, and stays on their page', async () => {
  const sent = await returnFromCognito('/orders')
  window.history.replaceState(null, '', `/?error=login_required&error_description=Login+required&state=${sent.searchParams.get('state') ?? ''}`)

  openStore()

  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()
  expect(window.location.pathname + window.location.search).toBe('/orders')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('asks Cognito for nobody when nobody was signed in, or they signed out', async () => {
  const goTo = reload()
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  expect(goTo).not.toHaveBeenCalled()

  cleanup()
  vi.restoreAllMocks()
  await openOrders()
  watchLeaving()
  await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }))
  await vi.waitFor(() => {
    expect(events.map((e) => e.kind)).toEqual(['signedIn', 'signedOut'])
  })
  expect(reload()).not.toHaveBeenCalled()
})

it('signs out at Cognito too, and leaves nothing for the next person at this computer', async () => {
  const cognito = await openOrders()
  const leave = watchLeaving()
  const send = vi.spyOn(window, 'fetch')

  await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }))

  // Only this address makes Cognito forget them. Without it, "Sign in" would let the next person in.
  const address = new URL(leave.mock.calls[0]?.[0] ?? '')
  expect(address.origin + address.pathname).toBe('https://login.example.com/logout')
  expect(Object.fromEntries(address.searchParams)).toEqual({ client_id: 'store', logout_uri: `${window.location.origin}/` })
  await vi.waitFor(() => {
    expect(revoked).toEqual([{ token: 'the-refresh-token', client_id: 'store' }])
  })
  // Without this, the browser drops the request when it leaves the page.
  expect(send).toHaveBeenCalledWith('https://login.example.com/oauth2/revoke', expect.objectContaining({ keepalive: true }))
  expect(send).toHaveBeenCalledWith('/api/v1/session-events', expect.objectContaining({ body: '{"kind":"signedOut"}', keepalive: true }))
  // The browser may keep this page, and show it again for the Back button.
  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()
  expect(screen.queryByText('ada@example.com')).not.toBeInTheDocument()
  // Nor does it renew a token for somebody who is gone.
  await wait(15 * minutes)
  expect(cognito.renewals).toBe(0)
})

it('forgets that somebody was signed in, also in a tab that lost its customer before', async () => {
  const cognito = await openOrders()
  cognito.answer = 'refused'
  sleep(60 * minutes)
  await openOrdersAgain()
  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()
  expect(window.sessionStorage).toHaveLength(1)
  const otherTab = new BroadcastChannel('signed-out')

  otherTab.postMessage('')

  // Otherwise the next reload would sign in whoever is at Cognito by then.
  await vi.waitFor(() => {
    expect(window.sessionStorage).toHaveLength(0)
  })
  expect(revoked).toEqual([])
  otherTab.close()
})

it.each(['here', 'in another tab'])('stays signed out when a new token arrives after signing out %s', async (where) => {
  await openOrders()
  const renewal = vi.fn()
  let answer = () => {}
  const answered = new Promise<void>((resolve) => {
    answer = resolve
  })
  server.use(
    http.post('https://login.example.com/oauth2/token', async () => {
      renewal()
      await answered
      return HttpResponse.json({ access_token: 'late', refresh_token: 'the-refresh-token', id_token: idToken(), token_type: 'Bearer', expires_in: 900 })
    }),
  )
  await wait(14.5 * minutes)
  expect(renewal).toHaveBeenCalledOnce()
  const otherTab = new BroadcastChannel('signed-out')
  if (where === 'here') {
    watchLeaving()
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole('button', { name: 'Sign out' }))
  } else {
    otherTab.postMessage('')
  }
  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()

  const arrived = new Promise((resolve) => {
    server.events.on('response:mocked', resolve)
  })
  answer()
  await arrived
  await wait(100)

  expect(screen.getByText(/to see your orders/)).toBeInTheDocument()
  expect(screen.queryByText('ada@example.com')).not.toBeInTheDocument()
  // The new token is taken back like the first one, and the log still shows one sign-out.
  expect(revoked).toHaveLength(2)
  expect(events.map((e) => e.kind)).toEqual(['signedIn', 'signedOut'])
  otherTab.close()
})

it('stays signed out when a sign-in is finished after signing out in another tab', async () => {
  const asked = vi.fn()
  let answer = () => {}
  const answered = new Promise<void>((resolve) => {
    answer = resolve
  })
  server.use(
    http.post('https://login.example.com/oauth2/token', async () => {
      asked()
      await answered
      return HttpResponse.json({ access_token: 'late', refresh_token: 'late-refresh', id_token: idToken(), token_type: 'Bearer', expires_in: 900 })
    }),
  )
  await returnFromCognito('/orders')
  openStore()
  await vi.waitFor(() => {
    expect(asked).toHaveBeenCalledOnce()
  })
  const otherTab = new BroadcastChannel('signed-out')
  const heard = new Promise((resolve) => {
    const thisTab = new BroadcastChannel('signed-out')
    thisTab.addEventListener('message', () => {
      thisTab.close()
      resolve(undefined)
    })
  })
  otherTab.postMessage('')
  await act(() => heard)

  answer()

  // The new tokens are taken back too, and a reload does not ask Cognito for the customer. The page never asks
  // for the orders: no such request was expected, so one would fail this test.
  await vi.waitFor(() => {
    expect(revoked).toEqual([{ token: 'late-refresh', client_id: 'store' }])
  })
  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()
  expect(screen.queryByText('ada@example.com')).not.toBeInTheDocument()
  expect(window.sessionStorage).toHaveLength(0)
  otherTab.close()
})

it('still signs out when the token cannot be revoked', async () => {
  await openOrders()
  const leave = watchLeaving()
  server.use(http.post('https://login.example.com/oauth2/revoke', () => HttpResponse.error()))

  await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }))

  expect(leave).toHaveBeenCalledOnce()
})

it('signs out when the customer signs out in another tab', async () => {
  await openOrders()
  const otherTab = new BroadcastChannel('signed-out')

  otherTab.postMessage('')

  expect(await screen.findByText(/to see your orders/)).toBeInTheDocument()
  expect(screen.queryByText('ada@example.com')).not.toBeInTheDocument()
  await vi.waitFor(() => {
    expect(revoked).toEqual([{ token: 'the-refresh-token', client_id: 'store' }])
    expect(events.map((e) => e.kind)).toEqual(['signedIn', 'signedOut'])
  })
  expect(reload()).not.toHaveBeenCalled()
  otherTab.close()
})

it('tells the other tabs when the customer signs out here', async () => {
  await openOrders()
  watchLeaving()
  const otherTab = new BroadcastChannel('signed-out')
  const heard = vi.fn()
  otherTab.addEventListener('message', heard)

  await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }))

  await vi.waitFor(() => {
    expect(heard).toHaveBeenCalledOnce()
  })
  otherTab.close()
})
