import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { KeyboardEvent } from 'react'
import { Link } from 'wouter'

import { ApiError } from '@/api/client'
import { hasUnansweredOrder, orderIdFor, orderOne, ordersKey, sendingAnOrder } from '@/api/orders'
import { productsKey, type Product } from '@/api/products'
import { useCustomer } from '@/customer/customer'

import { ErrorId } from './ErrorId'

const buttonStyle =
  'rounded-md border border-zinc-900 px-3 py-1.5 text-sm font-medium hover:bg-zinc-900 hover:text-white aria-disabled:opacity-50'

// The two clicks of a double click are usually less than half a second apart. This leaves room for slower hands.
const doubleClick = 1_000

/** While Enter is held down, the browser clicks again and again. One press is one order, however long it lasts. */
function ignoreHeldEnter(event: KeyboardEvent) {
  if (event.key === 'Enter' && event.repeat) event.preventDefault()
}

export function OrderButton({ product }: Readonly<{ product: Product }>) {
  const customer = useCustomer()
  const queryClient = useQueryClient()
  const order = useMutation({
    ...sendingAnOrder,
    // The ID comes in from the click. Made here, every retry would get a new one, and be a new order.
    mutationFn: ({ getToken, id }: { getToken: () => Promise<string>; id: string }) => orderOne(getToken, product.id, id),
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401 && customer.status === 'signedIn') customer.forget()
    },
    onSettled: () => {
      // The stock has changed, or was not what the page showed.
      void queryClient.invalidateQueries({ queryKey: productsKey })
      void queryClient.invalidateQueries({ queryKey: ordersKey })
    },
  })

  // Before the line below: a browser that blocks storage gets no sign-in, and would throw an error there.
  if (customer.status !== 'signedIn' && customer.status !== 'signedOut') return null

  // An order without an answer may have taken the last one, so asking again must stay possible.
  const isUnanswered = hasUnansweredOrder(product.id, customer.status === 'signedIn' ? customer.id : undefined)
  const canOrder = product.isAvailable || isUnanswered
  const label = isUnanswered && !product.isAvailable ? 'Try order again' : 'Order one'

  if (customer.status === 'signedOut') {
    // A <div> with the button first, as below. So it stays the same button when a click signs the customer out,
    // and keeps the focus.
    return (
      <div>
        {canOrder && (
          <button type="button" className={buttonStyle} onKeyDown={ignoreHeldEnter} onClick={customer.signIn}>
            Sign in to order
          </button>
        )}
        {/* This click is what signed them out: their session had ended. The ID of the order is still there. */}
        {order.error instanceof ApiError && order.error.status === 401 && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            You were signed out before the order was confirmed. Sign in and try again: you won’t get it twice.
          </p>
        )}
      </div>
    )
  }

  const isBusy = order.isPending || !canOrder
  return (
    <div>
      {/* After a click it stays, also when that took the last one: the focus is on it. */}
      {(canOrder || !order.isIdle) && (
        <button
          type="button"
          className={buttonStyle}
          aria-label={`${label} ${product.name}`}
          // Not "disabled": that takes the focus away, and somebody who uses the keyboard is back at the top of the page.
          aria-disabled={isBusy}
          onKeyDown={ignoreHeldEnter}
          onClick={() => {
            if (isBusy) return
            // The answer can come between the two clicks of a double click. The second one is not for a second order.
            if (order.isSuccess && Date.now() - order.submittedAt < doubleClick) return
            order.mutate({ getToken: customer.getToken, id: orderIdFor(product.id, customer.id) })
          }}
        >
          {order.isPending ? 'Ordering…' : label}
        </button>
      )}
      {order.isSuccess && (
        <p role="status" className="mt-2 text-sm text-green-800">
          Ordered.{' '}
          <Link href="/orders" className="underline">
            See your orders
          </Link>
        </p>
      )}
      {order.isError && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {(order.error instanceof ApiError && order.error.status === 409 && order.error.detail) ||
            'Couldn’t confirm the order. Try again: you won’t get it twice.'}
          <ErrorId error={order.error} />
        </p>
      )}
    </div>
  )
}
