import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { beforeEach, expect, it } from 'vitest'

import type { Product } from '@/api/products'
import { server } from '@/test/setup'

import { ProductBrowser } from './ProductBrowser'

const lamp: Product = {
  id: '1',
  name: 'Aurora Lamp',
  description: 'A lamp',
  price: 49.5,
  currency: 'USD',
  category: 'Home',
  sellerId: 'seller',
  stockQuantity: 10,
  isAvailable: true,
}
const kettle: Product = { ...lamp, id: '2', name: 'Quantum Kettle', isAvailable: false }

let searches: string[]

beforeEach(() => {
  searches = []
  server.use(
    http.get('/api/v1/products', () => HttpResponse.json([lamp])),
    http.get('/api/v1/products/search', ({ request }) => {
      const query = new URL(request.url).searchParams.get('query') ?? ''
      searches.push(query)
      return HttpResponse.json(query === 'kettle' ? [kettle] : [])
    }),
  )
})

function renderBrowser() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ProductBrowser />
    </QueryClientProvider>,
  )
}

const searchBox = () => screen.getByRole('searchbox', { name: 'Search products' })

it('lists products with their price and stock', async () => {
  renderBrowser()

  expect(await screen.findByText('Aurora Lamp')).toBeInTheDocument()
  expect(screen.getByText('$49.50')).toBeInTheDocument()
  expect(screen.getByText(/10 in stock/)).toBeInTheDocument()
})

it('says so when there are no products', async () => {
  server.use(http.get('/api/v1/products', () => HttpResponse.json([])))
  renderBrowser()

  expect(await screen.findByText('No products yet.')).toBeInTheDocument()
})

it('hides the details when the API fails, and shows the ID that finds them', async () => {
  const headers = { 'apigw-requestid': 'JEgLqipKiYcEMLQ=' }
  server.use(http.get('/api/v1/products', () => HttpResponse.json({ title: 'secret detail' }, { status: 500, headers })))
  renderBrowser()

  expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't load products.*Error ID: JEgLqipKiYcEMLQ=/)
  expect(screen.queryByText(/secret detail/)).not.toBeInTheDocument()
  expect(screen.queryByText(/Loading products/)).not.toBeInTheDocument()
})

it('searches once, after the typing pauses', async () => {
  renderBrowser()
  await screen.findByText('Aurora Lamp')
  await userEvent.type(searchBox(), 'kettle')

  expect(await screen.findByText('Quantum Kettle')).toBeInTheDocument()
  expect(screen.getByText('Unavailable')).toBeInTheDocument()
  expect(screen.queryByText('Aurora Lamp')).not.toBeInTheDocument()
  expect(searches).toEqual(['kettle'])
})

it('names the search that found nothing, special characters included', async () => {
  renderBrowser()
  await userEvent.type(searchBox(), '50% & more')

  expect(await screen.findByText('No products match “50% & more”.')).toBeInTheDocument()
  expect(searches).toEqual(['50% & more'])
})

// The API refuses a longer one, and the customer could not see why.
it('sends no more of a long search than the API takes', async () => {
  renderBrowser()
  const user = userEvent.setup()
  await user.click(searchBox())
  await user.paste('a'.repeat(201))

  await waitFor(() => {
    expect(searches).toEqual(['a'.repeat(200)])
  })
})

it('does not say that nothing matches before the answer is there', async () => {
  server.use(
    http.get('/api/v1/products/search', async ({ request }) => {
      if (new URL(request.url).searchParams.get('query') !== 'kettle') return HttpResponse.json([])
      await delay(200)
      return HttpResponse.json([kettle])
    }),
  )
  renderBrowser()
  await userEvent.type(searchBox(), 'zzz')
  await screen.findByText('No products match “zzz”.')
  await userEvent.clear(searchBox())
  await userEvent.type(searchBox(), 'kettle')

  expect(await screen.findByText('Loading products…')).toBeInTheDocument()
  expect(screen.queryByText(/No products match/)).not.toBeInTheDocument()
  expect(await screen.findByText('Quantum Kettle')).toBeInTheDocument()
})
