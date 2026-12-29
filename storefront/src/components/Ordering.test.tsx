import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { StrictMode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { orderIdFor, orderOne } from '@/api/orders'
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
const signedIn: Customer = { status: 'signedIn', id: 'ada', name: 'Ada', getToken, signOut: vi.fn(), forget }

function show(customer: Customer, page = <ProductBrowser />) {
  // As in main.tsx, but without waiting between two attempts. StrictMode runs every Effect twice.
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 2, retryDelay: 0 }, mutations: { retryDelay: 0 } } })
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <CustomerContext value={customer}>{page}</CustomerContext>
      </QueryClientProvider>
    </StrictMode>,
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

/** Shown as disabled, but without the attribute that makes a browser take the focus away. This DOM does not do that. */
function expectBusy(button: HTMLElement) {
  expect(button).toHaveAttribute('aria-disabled', 'true')
  expect(button).toBeEnabled()
}

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  server.use(http.get('/api/v1/products', () => HttpResponse.json([lamp, { ...lamp, id: 'hub', name: 'Hub', stockQuantity: 0, isAvailable: false }])))
})

afterEach(() => {
  vi.useRealTimers()
  onlineManager.setOnline(true)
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

it('still says that the order was placed when the products cannot be loaded again', async () => {
  server.use(
    http.put('/api/v1/orders/:id', () => {
      server.use(http.get('/api/v1/products', () => new HttpResponse(null, { status: 503 })))
      return HttpResponse.json(order)
    }),
  )
  const user = show(signedIn)

  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))

  // Without "Ordered.", the customer would click again, and that is a second order.
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn\'t check for changes')
  expect(screen.getByText(/Ordered\./)).toBeInTheDocument()
})

it('shows a new order in the list, and the stock again after it is cancelled', async () => {
  let orders = [] as unknown[]
  let stockQuantity = 3
  server.use(
    http.get('/api/v1/products', () => HttpResponse.json([{ ...lamp, stockQuantity }])),
    http.get('/api/v1/orders', () => HttpResponse.json(orders)),
    http.put('/api/v1/orders/:id', () => {
      orders = [order]
      stockQuantity = 2
      return HttpResponse.json(order)
    }),
    http.post('/api/v1/orders/o1/cancel', () => {
      orders = [cancelled]
      stockQuantity = 3
      return HttpResponse.json(cancelled)
    }),
  )
  const user = show(
    signedIn,
    <>
      <ProductBrowser />
      <Orders />
    </>,
  )
  await screen.findByText(/haven't ordered anything/)

  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  expect(await screen.findByText('1 × Lamp')).toBeInTheDocument()
  expect(await screen.findByText(/2 in stock/)).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Cancel order' }))
  await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))
  expect(await screen.findByText('Cancelled')).toBeInTheDocument()
  expect(await screen.findByText(/3 in stock/)).toBeInTheDocument()
})

it('says at once that an order without a network failed, and does not send it later', async () => {
  const ids: unknown[] = []
  server.use(
    http.put('/api/v1/orders/:id', ({ params }) => {
      ids.push(params.id)
      return HttpResponse.error()
    }),
  )
  const user = show(signedIn)
  const button = await screen.findByRole('button', { name: 'Order one Lamp' })

  onlineManager.setOnline(false)
  await user.click(button)
  expect(await screen.findByRole('alert')).toHaveTextContent('you won’t get it twice')
  expect(ids).toHaveLength(3)

  onlineManager.setOnline(true)
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(ids).toHaveLength(3)
})

it('repeats an order with the same ID when the API was busy', async () => {
  const ids: unknown[] = []
  server.use(
    http.put('/api/v1/orders/:id', ({ params }) => {
      ids.push(params.id)
      return ids.length === 1 ? HttpResponse.json({ message: 'Too Many Requests' }, { status: 429 }) : HttpResponse.json(order)
    }),
  )

  await show(signedIn).click(await screen.findByRole('button', { name: 'Order one Lamp' }))

  expect(await screen.findByText(/Ordered\./)).toBeInTheDocument()
  expect(ids).toHaveLength(2)
  expect(ids[1]).toBe(ids[0])
})

it('forgets a customer whose token is refused when they order, and keeps the ID for when they are back', async () => {
  server.use(http.put('/api/v1/orders/:id', () => HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })))

  await show(signedIn).click(await screen.findByRole('button', { name: 'Order one Lamp' }))

  await waitFor(() => {
    expect(forget).toHaveBeenCalled()
  })
  expect(window.sessionStorage).toHaveLength(1)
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
  vi.setSystemTime(Date.now() + 1_000)
  await user.click(screen.getByRole('button', { name: 'Order one Lamp' }))
  await waitFor(() => {
    expect(ids).toHaveLength(3)
  })

  expect(ids[1]).toBe(ids[0])
  expect(ids[2]).not.toBe(ids[0])
})

it('takes a second click right after an order for a double click, also when the answer was faster', async () => {
  // The clock stands still, or a slow computer would make two clicks of it.
  vi.setSystemTime(Date.now())
  const ids: unknown[] = []
  server.use(
    http.put('/api/v1/orders/:id', ({ params }) => {
      ids.push(params.id)
      return HttpResponse.json(order)
    }),
  )
  const user = show(signedIn)

  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  await screen.findByText(/Ordered\./)
  await user.click(screen.getByRole('button', { name: 'Order one Lamp' }))

  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(ids).toHaveLength(1)
  expect(screen.getByText(/Ordered\./)).toBeInTheDocument()
})

it('takes no other click while an order is on its way', async () => {
  const answer = gate()
  const place = vi.fn(async () => {
    await answer.opened
    return HttpResponse.json(order)
  })
  server.use(http.put('/api/v1/orders/:id', place))
  const user = show(signedIn)
  const button = await screen.findByRole('button', { name: 'Order one Lamp' })

  await user.click(button)
  expect(button).toHaveTextContent('Ordering…')
  expectBusy(button)
  await user.click(button)

  answer.open()
  expect(await screen.findByText(/Ordered\./)).toBeInTheDocument()
  expect(place).toHaveBeenCalledOnce()
  expect(button).toHaveAttribute('aria-disabled', 'false')
})

it.each([
  ['the order took the last one', () => HttpResponse.json(order), /Ordered\./],
  ['somebody else took the last one', () => HttpResponse.json({ detail: 'No longer available.' }, { status: 409 }), /No longer available\./],
])('keeps the button, and the focus on it, when %s', async (_, answer, text) => {
  const place = vi.fn(() => {
    server.use(http.get('/api/v1/products', () => HttpResponse.json([{ ...lamp, stockQuantity: 0, isAvailable: false }])))
    return answer()
  })
  server.use(http.put('/api/v1/orders/:id', place))
  const user = show(signedIn)
  const button = await screen.findByRole('button', { name: 'Order one Lamp' })

  await user.click(button)
  expect(await screen.findByText(text)).toBeInTheDocument()
  expect(await screen.findByText('Unavailable')).toBeInTheDocument()

  expect(button).toHaveFocus()
  expect(button).toHaveAccessibleName('Order one Lamp')
  expectBusy(button)
  vi.setSystemTime(Date.now() + 1_000)
  await user.click(button)
  expect(place).toHaveBeenCalledOnce()
})

it.each([
  ['Order one Lamp', signedIn],
  ['Sign in to order', signedOut],
])('takes a held Enter key on "%s" for one press, and leaves other keys alone', async (name, customer) => {
  show(customer)
  const button = await screen.findByRole('button', { name })

  // fireEvent says whether the browser may go on, which for Enter means a click.
  expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true)
  expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false)
  expect(fireEvent.keyDown(button, { key: 'Tab', repeat: true })).toBe(true)
})

// A timeout can come after the order was saved, so it says as little as no answer at all.
it.each([
  ['no answer', () => HttpResponse.error()],
  ['a timeout', () => new HttpResponse(null, { status: 504 })],
])('still knows an order that got %s after the page was left', async (_, fail) => {
  const ids: unknown[] = []
  server.use(
    http.put('/api/v1/orders/:id', ({ params }) => {
      ids.push(params.id)
      return ids.length <= 3 ? fail() : HttpResponse.json(order)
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

it('gives an unanswered order to nobody but the customer who placed it', async () => {
  const ids: unknown[] = []
  server.use(
    http.put('/api/v1/orders/:id', ({ params }) => {
      ids.push(params.id)
      return HttpResponse.error()
    }),
  )
  const order = async (customer: Customer) => {
    cleanup()
    await show(customer).click(await screen.findByRole('button', { name: 'Order one Lamp' }))
    await screen.findByRole('alert')
    return ids.at(-1)
  }

  const adas = await order(signedIn)
  const bobs = await order({ ...signedIn, id: 'bob' })

  expect(bobs).not.toBe(adas)
  expect(await order(signedIn)).toBe(adas)
})

it('leaves the ID of a newer order alone', async () => {
  server.use(http.put('/api/v1/orders/:id', () => HttpResponse.json(order)))
  const newer = orderIdFor('lamp', 'ada')

  await orderOne(getToken, 'lamp', 'an-older-id')

  expect(orderIdFor('lamp', 'ada')).toBe(newer)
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
  expectBusy(await screen.findByRole('button', { name: 'Order one Lamp' }))
})

// Only a 409 says why in words for the customer.
it.each([
  [409, 'No longer available.'],
  [400, 'Couldn’t confirm the order.'],
])('starts over with a new ID after the store said no with a %i', async (status, text) => {
  const ids: unknown[] = []
  server.use(
    http.put('/api/v1/orders/:id', ({ params }) => {
      ids.push(params.id)
      return HttpResponse.json({ detail: 'No longer available.' }, { status })
    }),
  )
  const user = show(signedIn)
  await user.click(await screen.findByRole('button', { name: 'Order one Lamp' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(text)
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
  // The buttons are gone. Somebody who uses the keyboard goes on from this order, and not from the top.
  expect(screen.getByRole('heading', { name: 'Order o1' })).toHaveFocus()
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
  expect(screen.getByRole('button', { name: 'Yes, cancel it' })).toHaveAttribute('aria-disabled', 'false')
})

it('keeps the list, and what became of the cancellation, when the orders cannot be loaded again', async () => {
  let lists = 0
  server.use(
    http.get('/api/v1/orders', () => (++lists === 1 ? HttpResponse.json([order]) : new HttpResponse(null, { status: 503 }))),
    http.post('/api/v1/orders/o1/cancel', () => new HttpResponse(null, { status: 503 })),
  )
  const user = show(signedIn, <Orders />)

  await user.click(await screen.findByRole('button', { name: 'Cancel order' }))
  await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))

  expect(await screen.findByText(/This list may be out of date/)).toBeInTheDocument()
  expect(screen.getByText(/You can safely try again/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Yes, cancel it' })).toHaveAttribute('aria-disabled', 'false')
})

it('says at once that a cancellation without a network failed, and does not send it later', async () => {
  const cancel = vi.fn(() => HttpResponse.error())
  server.use(
    http.get('/api/v1/orders', () => HttpResponse.json([order])),
    http.post('/api/v1/orders/o1/cancel', cancel),
  )
  const user = show(signedIn, <Orders />)
  await user.click(await screen.findByRole('button', { name: 'Cancel order' }))

  onlineManager.setOnline(false)
  await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))
  expect(await screen.findByText(/You can safely try again/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Yes, cancel it' })).toHaveAttribute('aria-disabled', 'false')
  expect(cancel).toHaveBeenCalledTimes(3)

  onlineManager.setOnline(true)
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(cancel).toHaveBeenCalledTimes(3)
})

it('takes no other click while a cancellation is on its way', async () => {
  const answer = gate()
  const cancel = vi.fn(async () => {
    await answer.opened
    server.use(http.get('/api/v1/orders', () => HttpResponse.json([cancelled])))
    return HttpResponse.json(cancelled)
  })
  server.use(
    http.get('/api/v1/orders', () => HttpResponse.json([order])),
    http.post('/api/v1/orders/o1/cancel', cancel),
  )
  const user = show(signedIn, <Orders />)
  await user.click(await screen.findByRole('button', { name: 'Cancel order' }))

  await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))
  await user.click(screen.getByRole('button', { name: 'Keep the order' }))
  await user.click(screen.getByRole('button', { name: 'Cancelling…' }))

  expectBusy(screen.getByRole('button', { name: 'Cancelling…' }))
  expectBusy(screen.getByRole('button', { name: 'Keep the order' }))
  answer.open()
  expect(await screen.findByText('Cancelled')).toBeInTheDocument()
  expect(cancel).toHaveBeenCalledOnce()
})

it('tries again when the orders cannot be loaded once', async () => {
  let lists = 0
  server.use(http.get('/api/v1/orders', () => (++lists === 1 ? new HttpResponse(null, { status: 503 }) : HttpResponse.json([order]))))
  show(signedIn, <Orders />)

  expect(await screen.findByText('1 × Lamp')).toBeInTheDocument()
})

it('says so when the orders cannot be loaded at all', async () => {
  server.use(http.get('/api/v1/orders', () => new HttpResponse(null, { status: 503 })))
  show(signedIn, <Orders />)

  expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load your orders.")
  expect(screen.queryByText(/Loading your orders/)).not.toBeInTheDocument()
})

it('shows that the order is cancelled, even when the orders cannot be loaded again', async () => {
  server.use(
    http.get('/api/v1/orders', () => HttpResponse.json([order])),
    http.post('/api/v1/orders/o1/cancel', () => {
      server.use(http.get('/api/v1/orders', () => new HttpResponse(null, { status: 503 })))
      return HttpResponse.json(cancelled)
    }),
  )
  const user = show(signedIn, <Orders />)
  await user.click(await screen.findByRole('button', { name: 'Cancel order' }))
  await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))

  expect(await screen.findByText(/This list may be out of date/)).toBeInTheDocument()
  expect(screen.getByText('Cancelled')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument()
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

it('counts an unanswered order as answered when the customer sees it in the list', async () => {
  const seen = orderIdFor('lamp', 'ada')
  const unseen = orderIdFor('hub', 'ada')
  server.use(http.get('/api/v1/orders', () => HttpResponse.json([{ ...order, id: seen }])))

  show(signedIn, <Orders />)
  await screen.findByText('1 × Lamp')

  // Otherwise the next click would say "Ordered." about an order that the customer already knows.
  expect(orderIdFor('lamp', 'ada')).not.toBe(seen)
  expect(orderIdFor('hub', 'ada')).toBe(unseen)
})
