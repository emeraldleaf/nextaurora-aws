import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, it, vi } from 'vitest'

import { server } from '@/test/setup'

import { App } from './App'

afterEach(() => {
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

function openStore(path: string) {
  window.history.replaceState(null, '', path)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App />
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

it('says so when there is no page at the address, and asks the API for nothing', () => {
  openStore('/nope')

  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'See the products' })).toHaveAttribute('href', '/')
})
