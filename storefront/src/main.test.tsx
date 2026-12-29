import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { server } from '@/test/setup'

/** Starts the store as the browser does: an empty page, and then the script. */
async function start({ onAws }: { onAws: boolean }) {
  vi.stubEnv('DEV', !onAws)
  document.body.innerHTML = '<div id="root"></div>'
  // The script runs when it is loaded, so every test has to load it again.
  vi.resetModules()
  await import('./main')
}

beforeEach(() => {
  server.use(http.get('/api/v1/products', () => HttpResponse.json([])))
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('has a customer who is always signed in on a developer’s machine', async () => {
  await start({ onAws: false })

  expect(await screen.findByText('Local customer')).toBeInTheDocument()
})

it('offers to sign in on AWS, and leaves the made-up customer out', async () => {
  server.use(
    http.get('/config.json', () =>
      HttpResponse.json({ clientId: 'store', issuer: 'https://issuer.example.com/pool', loginUrl: 'https://login.example.com' }),
    ),
  )

  await start({ onAws: true })

  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  expect(screen.queryByText('Local customer')).not.toBeInTheDocument()
})

it('asks for the products again when they cannot be loaded once', async () => {
  let lists = 0
  server.use(http.get('/api/v1/products', () => (++lists === 1 ? new HttpResponse(null, { status: 503 }) : HttpResponse.json([]))))

  await start({ onAws: false })

  // The store waits a second before it tries again.
  expect(await screen.findByText('No products yet.', undefined, { timeout: 3_000 })).toBeInTheDocument()
})

it('still shows the products on AWS when the settings for signing in are missing', async () => {
  server.use(http.get('/config.json', () => HttpResponse.json({ message: 'Not found' }, { status: 404 })))

  await start({ onAws: true })

  expect(await screen.findByText('No products yet.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument()
  expect(screen.getByText(/You can’t sign in right now/)).toBeInTheDocument()
  expect(screen.queryByText('Local customer')).not.toBeInTheDocument()
})

it('still shows the products on AWS in a browser that blocks storage', async () => {
  const refuse = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError')
  }
  // Firefox refuses this too, and only naming it at the top of a file would stop the whole page.
  vi.stubGlobal('BroadcastChannel', vi.fn(refuse))
  vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(refuse)

  await start({ onAws: true })

  expect(await screen.findByText('No products yet.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument()
  expect(screen.getByText(/You can’t sign in right now/)).toBeInTheDocument()
})
