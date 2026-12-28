import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, it, vi } from 'vitest'

import { CustomerContext, type Customer } from '@/customer/customer'
import { recordSessionEvents } from '@/test/sessionEvents'
import { server } from '@/test/setup'

import { App } from './App'

afterEach(() => {
  // First, or the page would follow the new address, and load the products once more during the next test.
  cleanup()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

const ada: Customer = { status: 'signedIn', id: 'ada', name: 'Ada', getToken: () => Promise.resolve('the-token'), signOut: vi.fn(), forget: vi.fn() }

function openStore(path: string, customer: Customer = { status: 'unavailable' }) {
  window.history.replaceState(null, '', path)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CustomerContext value={customer}>
        <App />
      </CustomerContext>
    </QueryClientProvider>,
  )
}

it('shows the products on the front page', async () => {
  const lamp = { id: 'lamp', name: 'Lamp', description: '', price: 20, currency: 'USD', category: 'Home', sellerId: 's', stockQuantity: 3, isAvailable: true }
  server.use(http.get('/api/v1/products', () => HttpResponse.json([lamp])))
  openStore('/')

  expect(await screen.findByRole('heading', { name: 'Lamp' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Products' })).toBeInTheDocument()
  expect(screen.getByText(/this is a demo.*no money changes hands/i)).toBeInTheDocument()
})

it('tells everyone what it keeps about them, and how to have it deleted', async () => {
  server.use(http.get('/api/v1/products', () => HttpResponse.json([])))
  openStore('/')
  await screen.findByText('No products yet.')

  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)

  await userEvent.click(screen.getByRole('link', { name: 'Your data' }))

  expect(scroll).toHaveBeenCalledWith(0, 0)

  expect(screen.getByRole('heading', { name: 'Your data' })).toBeInTheDocument()
  expect(screen.getByText(/test app.*you never pay/i)).toBeInTheDocument()
  expect(screen.getByText('Your email address')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'emeraldleaf.dev' })).toHaveAttribute('href', 'https://emeraldleaf.dev/about/')
})

it('names a new page in the tab, and starts a screen reader at its heading', async () => {
  server.use(
    http.get('/api/v1/products', () => HttpResponse.json([])),
    http.get('/api/v1/orders', () => HttpResponse.json([])),
  )
  openStore('/', ada)
  await screen.findByText('No products yet.')
  expect(document.title).toBe('Products · NextAurora')
  expect(document.body).toHaveFocus()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)

  for (const page of ['Your data', 'Your orders']) {
    await userEvent.click(screen.getByRole('link', { name: page }))

    expect(document.title).toBe(`${page} · NextAurora`)
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  }
  expect(await screen.findByText(/haven't ordered anything/)).toBeInTheDocument()
})

it('says so when there is no page at the address, and asks the API for nothing', () => {
  openStore('/nope')

  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  expect(document.title).toBe('Page not found · NextAurora')
  expect(screen.getByRole('link', { name: 'See the products' })).toHaveAttribute('href', '/')
})

it('keeps the rest of the store when a page cannot be drawn, and lets the customer go to another', async () => {
  // A price without a currency cannot be written down, and that error comes while the page is drawn.
  const broken = { id: 'x', name: 'X', description: '', price: 1, currency: '', category: '', sellerId: 's', stockQuantity: 1, isAvailable: true }
  server.use(http.get('/api/v1/products', () => HttpResponse.json([broken])))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  const events = recordSessionEvents()
  openStore('/', ada)

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on this page.')
  await waitFor(() => {
    expect(events).toEqual([{ kind: 'sawError', detail: expect.stringMatching(/^page \/ failed with \w+: /) as string, token: 'Bearer the-token', session: null }])
  })

  await userEvent.click(screen.getByRole('link', { name: 'Your data' }))

  expect(screen.getByRole('heading', { name: 'Your data' })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
