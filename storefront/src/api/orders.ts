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
    queryFn: async ({ signal }) =>
      request<Order[]>('/api/v1/orders', { signal, headers: await signedInHeaders(getToken) }),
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
// again in between, so it cannot live in the button. It is not a secret.
const key = (productId: string) => `unanswered-order:${productId}`

export const hasUnansweredOrder = (productId: string) => window.sessionStorage.getItem(key(productId)) !== null

/** The ID to order with: a new one, or the last one for this product if its answer never came. */
export function orderIdFor(productId: string) {
  const id = window.sessionStorage.getItem(key(productId)) ?? crypto.randomUUID()
  window.sessionStorage.setItem(key(productId), id)
  return id
}

// Another click may have been answered first, and a newer order may have started since.
function forgetOrder(productId: string, id: string) {
  if (window.sessionStorage.getItem(key(productId)) === id) window.sessionStorage.removeItem(key(productId))
}

/** Cancelling the same order again gives the same answer, so this is safe to repeat. */
export async function cancelOrder(getToken: GetToken, { id }: Order) {
  const order = await request<Order>(`/api/v1/orders/${id}/cancel`, {
    method: 'POST',
    headers: await signedInHeaders(getToken),
  })
  // Its answer may never have come. The next click on "Order one" is for a new order.
  for (const { productId } of order.lines) forgetOrder(productId, id)
  return order
}

/** Places an order for one. Every repeat must pass the same ID, so choose it once per click. */
export async function orderOne(getToken: GetToken, productId: string, id: string) {
  try {
    const order = await placeOrder(getToken, id, [{ productId, quantity: 1 }])
    forgetOrder(productId, id)
    return order
  } catch (error) {
    // The store said no, so there is no order with this ID. A 401 or 429 comes before the store.
    if (error instanceof ApiError && [400, 409].includes(error.status)) forgetOrder(productId, id)
    throw error
  }
}

// Yes when the answer got lost, or the API was busy or broken. No when it understood and refused.
export function isWorthRepeating(failures: number, error: Error) {
  const refused = error instanceof ApiError && error.status < 500 && error.status !== 429
  return failures < 2 && !refused
}
