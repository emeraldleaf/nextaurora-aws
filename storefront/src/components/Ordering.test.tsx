import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, expect, it, vi } from 'vitest'

import { cancelOrder, orderIdFor, orderOne } from '@/api/orders'
import { CustomerContext, type Customer } from '@/customer/customer'
import { recordSessionEvents } from '@/test/sessionEvents'
import { server } from '@/test/setup'

import { Orders } from './Orders'
import { ProductBrowser } from './ProductBrowser'

const lamp = {
  id: 'lamp',
  name: 'Lamp',
  description: '',
  price: 20,
  currency: 'USD',
  category: 'Home',
  sellerId: 's',
  stockQuantity: 3,
  isAvailable: true,
}
const order = {
  id: 'o1',
  placedAt: '2026-12-26T12:00:00Z',
  cancelledAt: null,
  total: 20,
  currency: 'USD',
  lines: [{ productId: 'lamp', productName: 'Lamp', quantity: 1, unitPrice: 20 }],
}

const signIn = vi.fn()
const forget = vi.fn()
const getToken = () => Promise.resolve('the-token')
const signedOut: Customer = { status: 'signedOut', failed: false, signIn }
const signedIn: Customer = { status: 'signedIn', name: 'Ada', getToken, signOut: vi.fn(), forget }

function show(customer: Customer, page = <ProductBrowser />) {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 }, mutations: { retryDelay: 0 } } })
  render(
    <QueryClientProvider client={client}>
      <CustomerContext value={customer}>{page}</CustomerContext>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

/** Holds an answer back until the test opens it. */
function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open: () => { open() } }
}

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  server.use(http.get('/api/v1/products', () => HttpResponse.json([lamp, { ...lamp, id: 'hub', name: 'Hub', stockQuantity: 0, isAvailable: false }])))
})

it('sends a visitor to sign in, and offers nothing that is sold out', async () => {
  const user = show(signedOut)

  await user.click(await screen.findByRole('button', { name: 'Sign in to order' }))

  expect(signIn).toHaveBeenCalledOnce()
})

it('orders one, only with the product and the quantity, and shows the new stock', async () => {
  let body: unknown
  let authorization: string | null = null
  server.use(
    http.put('/api/v1/orders/:id', async ({ request }) => {
      body = await request.json()
      authorization = request.headers.get('Authorization')
      server.use(http.get('/api/v1/products', () => HttpResponse.json([{ ...lamp, stockQuantity: 2 }])))
      return HttpResponse.json(order)
    }),
  )
  const user = show(signedIn)

  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))

  expect(await screen.findByText(/Ordered\./)).toBeInTheDocument()
  expect(await screen.findByText(/2 in stock/)).toBeInTheDocument()
  expect(body).toEqual({ lines: [{ productId: 'lamp', quantity: 1 }] })
  expect(authorization).toBe('Bearer the-token')
})

it('repeats an order with the same ID when the answer gets lost, and uses a new ID for the next one', async () => {
  const ids: unknown[] = []
  server.use(
    http.put('/api/v1/orders/:id', ({ params }) => {
      ids.push(params.id)
      return ids.length === 1 ? HttpResponse.error() : HttpResponse.json(order)
    }),
  )
  const user = show(signedIn)

  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  await screen.findByText(/Ordered\./)
  await user.click(screen.getByRole('button', { name: 'Order one Lamp' }))
  await waitFor(() => {
    expect(ids).toHaveLength(3)
  })

  expect(ids[1]).toBe(ids[0])
  expect(ids[2]).not.toBe(ids[0])
})

it('still knows an unanswered order after the page was left', async () => {
  const ids: unknown[] = []
  server.use(
    http.put('/api/v1/orders/:id', ({ params }) => {
      ids.push(params.id)
      return ids.length <= 3 ? HttpResponse.error() : HttpResponse.json(order)
    }),
  )
  const user = show(signedIn)
  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('you won’t get it twice')

  cleanup()
  await show(signedIn).click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  await screen.findByText(/Ordered\./)

  expect(ids).toHaveLength(4)
  expect(new Set(ids).size).toBe(1)
  expect(window.sessionStorage).toHaveLength(0)
})

it('sends one ID for two clicks, also when the first is answered while the second is on its way', async () => {
  const ids: unknown[] = []
  const first = gate()
  const second = gate()
  server.use(
    http.put('/api/v1/orders/:id', async ({ params }) => {
      const attempt = ids.push(params.id)
      if (attempt === 1) await first.opened
      if (attempt === 2) {
        await second.opened
        return HttpResponse.error()
      }
      return HttpResponse.json(order)
    }),
  )
  await show(signedIn).click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  await waitFor(() => {
    expect(ids).toHaveLength(1)
  })
  cleanup()
  await show(signedIn).click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  await waitFor(() => {
    expect(ids).toHaveLength(2)
  })

  first.open()
  await waitFor(() => {
    expect(window.sessionStorage).toHaveLength(0)
  })
  second.open()
  await screen.findByText(/Ordered\./)

  expect(ids).toHaveLength(3)
  expect(new Set(ids).size).toBe(1)
})

it('leaves the ID of a newer order alone', async () => {
  server.use(http.put('/api/v1/orders/:id', () => HttpResponse.json(order)))
  const newer = orderIdFor('lamp')

  await orderOne(getToken, 'lamp', 'an-older-id')

  expect(orderIdFor('lamp')).toBe(newer)
})

it('can still ask about an unanswered order that took the last one', async () => {
  const ids: unknown[] = []
  server.use(
    http.put('/api/v1/orders/:id', ({ params }) => {
      ids.push(params.id)
      server.use(http.get('/api/v1/products', () => HttpResponse.json([{ ...lamp, stockQuantity: 0, isAvailable: false }])))
      return ids.length <= 3 ? HttpResponse.error() : HttpResponse.json(order)
    }),
  )
  await show(signedIn).click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  await screen.findByRole('button', { name: 'Try order again Lamp' })

  // A reload can sign the customer out, and they need the way back in.
  cleanup()
  show(signedOut)
  expect(await screen.findByRole('button', { name: 'Sign in to order' })).toBeInTheDocument()

  cleanup()
  await show(signedIn).click(await screen.findByRole('button', { name: 'Try order again Lamp' }))
  await screen.findByText(/Ordered\./)

  expect(new Set(ids).size).toBe(1)
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})

it('starts over with a new ID after the store said no', async () => {
  const ids: unknown[] = []
  server.use(
    http.put('/api/v1/orders/:id', ({ params }) => {
      ids.push(params.id)
      return HttpResponse.json({ detail: 'No longer available.' }, { status: 409 })
    }),
  )
  const user = show(signedIn)
  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  await screen.findByRole('alert')
  await user.click(screen.getByRole('button', { name: 'Order one Lamp' }))
  await waitFor(() => {
    expect(ids).toHaveLength(2)
  })

  expect(ids[1]).not.toBe(ids[0])
})

it('says why the store refused, and does not ask again', async () => {
  let calls = 0
  server.use(
    http.put('/api/v1/orders/:id', () => {
      calls++
      return HttpResponse.json({ detail: 'No longer available.' }, { status: 409, headers: { 'apigw-requestid': 'not-shown' } })
    }),
  )
  const user = show(signedIn)

  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))

  expect(await screen.findByRole('alert')).toHaveTextContent(/^No longer available\.$/)
  expect(calls).toBe(1)
})

it('takes no for an answer when it comes as a web page and not from the API', async () => {
  // As when a server in between refuses. Reading it as JSON fails, and must not look like a lost answer.
  let calls = 0
  server.use(
    http.put('/api/v1/orders/:id', () => {
      calls++
      return HttpResponse.html('<h1>Forbidden</h1>', { status: 403 })
    }),
  )
  const user = show(signedIn)

  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t confirm the order.')
  expect(calls).toBe(1)
})

it('gives the ID of a failed request, so that the owner can find it in the log', async () => {
  const events = recordSessionEvents()
  const fail = (id: string) => () => new HttpResponse(null, { status: 503, headers: { 'apigw-requestid': id } })
  server.use(
    http.put('/api/v1/orders/:id', fail('order-failed')),
    http.get('/api/v1/orders', () => HttpResponse.json([order])),
    http.post('/api/v1/orders/o1/cancel', fail('cancel-failed')),
  )
  const user = show(
    signedIn,
    <>
      <ProductBrowser />
      <Orders />
    </>,
  )

  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  expect(await screen.findByText('Error ID: order-failed')).toBeInTheDocument()

  await user.click(await screen.findByRole('button', { name: 'Cancel order' }))
  await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))
  expect(await screen.findByText('Error ID: cancel-failed')).toBeInTheDocument()

  // Once each, however often React draws them and the store tries again.
  await waitFor(() => {
    expect(events).toEqual([
      { kind: 'sawError', detail: 'request order-failed answered 503', token: 'Bearer the-token', session: null },
      { kind: 'sawError', detail: 'request cancel-failed answered 503', token: 'Bearer the-token', session: null },
    ])
  })
})

it('gives the ID when the orders cannot be loaded, and also when the log cannot be reached', async () => {
  server.use(
    http.post('/api/v1/session-events', () => HttpResponse.error()),
    http.get('/api/v1/orders', () => new HttpResponse(null, { status: 503, headers: { 'apigw-requestid': 'list-failed' } })),
  )
  show(signedIn, <Orders />)

  expect(await screen.findByText('Error ID: list-failed')).toBeInTheDocument()
})

it('forgets a customer whose token is refused', async () => {
  server.use(http.get('/api/v1/orders', () => HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })))

  show(signedIn, <Orders />)

  await waitFor(() => {
    expect(forget).toHaveBeenCalled()
  })
})

it('lists the orders with what they cost', async () => {
  server.use(http.get('/api/v1/orders', () => HttpResponse.json([order])))

  show(signedIn, <Orders />)

  expect(await screen.findByText('1 × Lamp')).toBeInTheDocument()
  expect(screen.getByText('$20.00')).toBeInTheDocument()
})

it.each([
  ['unavailable', /can’t sign in right now/],
  ['loading', /Signing in/],
] as const)('explains itself while sign-in is %s', (status, text) => {
  show({ status }, <Orders />)

  expect(screen.getByRole('status')).toHaveTextContent(text)
})

it('tells two orders for the same product apart', async () => {
  const older = { ...order, id: '07c67d71-0dfb-4ed7-b43b-71f769d79f3d' }
  const newer = { ...order, id: '7ab24173-f824-4870-9d5c-0a1b2c3d4e5f' }
  server.use(http.get('/api/v1/orders', () => HttpResponse.json([newer, older])))
  show(signedIn, <Orders />)

  expect(await screen.findByText('Newest first')).toBeInTheDocument()
  expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Order 7ab24173', 'Order 07c67d71'])
  expect(screen.getAllByRole('button', { name: 'Cancel order' })[1]).toHaveAccessibleDescription('Order 07c67d71')
})

const cancelled = { ...order, cancelledAt: '2026-12-26T13:00:00Z' }

it('cancels an order after asking once, and then shows it as cancelled', async () => {
  let authorization: string | null = null
  server.use(
    http.get('/api/v1/orders', () => HttpResponse.json([order])),
    http.post('/api/v1/orders/o1/cancel', ({ request }) => {
      authorization = request.headers.get('Authorization')
      server.use(http.get('/api/v1/orders', () => HttpResponse.json([cancelled])))
      return HttpResponse.json(cancelled)
    }),
  )
  const user = show(signedIn, <Orders />)

  await user.click(await screen.findByRole('button', { name: 'Cancel order' }))
  expect(authorization).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))

  expect(await screen.findByText('Cancelled')).toBeInTheDocument()
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
  expect(authorization).toBe('Bearer the-token')
})

// A request that no test expected is an error, so this fails if a double click cancels.
it('keeps the order after a double click', async () => {
  server.use(http.get('/api/v1/orders', () => HttpResponse.json([order])))
  const user = show(signedIn, <Orders />)

  await user.dblClick(await screen.findByRole('button', { name: 'Cancel order' }))

  expect(screen.getByRole('button')).toHaveTextContent('Cancel order')
})

it('repeats a cancellation when the answer gets lost, and says so when none comes', async () => {
  let calls = 0
  server.use(
    http.get('/api/v1/orders', () => HttpResponse.json([order])),
    http.post('/api/v1/orders/o1/cancel', () => {
      calls++
      return HttpResponse.error()
    }),
  )
  const user = show(signedIn, <Orders />)

  await user.click(await screen.findByRole('button', { name: 'Cancel order' }))
  await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('You can safely try again')
  expect(calls).toBe(3)
  expect(screen.getByRole('button', { name: 'Yes, cancel it' })).toBeEnabled()
})

it('forgets a customer whose token is refused when they cancel', async () => {
  server.use(
    http.get('/api/v1/orders', () => HttpResponse.json([order])),
    http.post('/api/v1/orders/o1/cancel', () => HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })),
  )
  const user = show(signedIn, <Orders />)

  await user.click(await screen.findByRole('button', { name: 'Cancel order' }))
  await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))

  await waitFor(() => {
    expect(forget).toHaveBeenCalled()
  })
})

it('uses a new ID after an unanswered order was cancelled from the list', async () => {
  const id = orderIdFor('lamp')
  server.use(http.post('/api/v1/orders/:id/cancel', () => HttpResponse.json({ ...cancelled, id })))

  await cancelOrder(getToken, { ...order, id })

  expect(orderIdFor('lamp')).not.toBe(id)
})
