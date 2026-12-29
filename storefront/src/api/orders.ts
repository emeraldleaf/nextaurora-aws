import { queryOptions } from '@tanstack/react-query'

import { ApiError, request } from './client'
import { signedInHeaders } from './signedIn'

// The same fields as OrderDto in src/NextAurora.Orders.
export interface Order {
  id: string
  placedAt: string
  cancelledAt: string | null
  total: number
  currency: string
  lines: { productId: string; productName: string; quantity: number; unitPrice: number }[]
}

type GetToken = () => Promise<string>

export const ordersKey = ['orders']

export function ordersQuery(getToken: GetToken) {
  return queryOptions({
    queryKey: ordersKey,
    queryFn: async ({ signal }) => {
      const orders = await request<Order[]>('/api/v1/orders', { signal, headers: await signedInHeaders(getToken) })
      // The customer sees these now, so none of them is unanswered. The next click on "Order one" is for a new order.
      for (const { id } of orders) forgetOrder(id)
      return orders
    },
    retry: isWorthRepeating,
  })
}

/** Sending the same ID again returns the first order, so this is safe to repeat. */
async function placeOrder(getToken: GetToken, id: string, lines: { productId: string; quantity: number }[]) {
  return request<Order>(`/api/v1/orders/${id}`, {
    method: 'PUT',
    headers: { ...(await signedInHeaders(getToken)), 'Content-Type': 'application/json' },
    body: JSON.stringify({ lines }),
  })
}

// The ID of an order without an answer yet, kept until there is one. The page may be left or loaded
// again in between, so it cannot live in the button. It is not a secret, but it belongs to one customer: with
// it, the next one in this tab would be refused, and without it, the same one could order twice.
const key = (productId: string, customerId = '') => `unanswered-order:${productId}:${customerId}`

/** While nobody is signed in, anybody's order counts. It may be theirs, and they need the way back in. */
export const hasUnansweredOrder = (productId: string, customerId?: string) =>
  Object.keys(window.sessionStorage).some((name) => name.startsWith(key(productId, customerId)))

/** The ID to order with: a new one, or this customer's last one for the product if its answer never came. */
export function orderIdFor(productId: string, customerId: string) {
  const id = window.sessionStorage.getItem(key(productId, customerId)) ?? crypto.randomUUID()
  window.sessionStorage.setItem(key(productId, customerId), id)
  return id
}

// By the ID and not by the product: a newer order for the same product may have started since.
function forgetOrder(id: string) {
  for (const [name, value] of Object.entries(window.sessionStorage)) {
    if (value === id) window.sessionStorage.removeItem(name)
  }
}

/** Cancelling the same order again gives the same answer, so this is safe to repeat. */
export async function cancelOrder(getToken: GetToken, { id }: Order) {
  return request<Order>(`/api/v1/orders/${id}/cancel`, {
    method: 'POST',
    headers: await signedInHeaders(getToken),
  })
}

/** Places an order for one. Every repeat must pass the same ID, so choose it once per click. */
export async function orderOne(getToken: GetToken, productId: string, id: string) {
  try {
    const order = await placeOrder(getToken, id, [{ productId, quantity: 1 }])
    forgetOrder(id)
    return order
  } catch (error) {
    // The store said no, so there is no order with this ID. A 401 or 429 comes before the store.
    if (error instanceof ApiError && [400, 409].includes(error.status)) forgetOrder(id)
    throw error
  }
}

/**
 * How a click that changes an order is sent. By default, a click without a network waits, and is sent whenever
 * the network is back, with nobody watching. "always" tries at once, so the customer reads that it failed.
 */
export const sendingAnOrder = { networkMode: 'always', retry: isWorthRepeating } as const

// Yes when the answer got lost, or the API was busy or broken. No when it understood and refused.
export function isWorthRepeating(failures: number, error: Error) {
  const refused = error instanceof ApiError && error.status < 500 && error.status !== 429
  return failures < 2 && !refused
}
