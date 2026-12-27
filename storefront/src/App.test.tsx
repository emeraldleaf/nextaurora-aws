import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, it } from 'vitest'

import { server } from '@/test/setup'

import { App } from './App'

afterEach(() => {
  window.history.replaceState(null, '', '/')
})

function openStore(path: string) {
  window.history.replaceState(null, '', path)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App />
    </QueryClientProvider>,
  )
}

it('shows the products on the front page', () => {
  server.use(http.get('/api/v1/products', () => HttpResponse.json([])))
  openStore('/')

  expect(screen.getByRole('heading', { name: 'Products' })).toBeInTheDocument()
})

it('says so when there is no page at the address, and asks the API for nothing', () => {
  openStore('/nope')

  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'See the products' })).toHaveAttribute('href', '/')
})
