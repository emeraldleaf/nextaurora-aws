import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'wouter'

import { ApiError } from '@/api/client'
import { hasUnansweredOrder, orderIdFor, orderOne, ordersKey, sendingAnOrder } from '@/api/orders'
import { productsKey, type Product } from '@/api/products'
import { useCustomer } from '@/customer/customer'

import { ErrorId } from './ErrorId'

const buttonStyle =
  'rounded-md border border-zinc-900 px-3 py-1.5 text-sm font-medium hover:bg-zinc-900 hover:text-white disabled:opacity-50'

// The two clicks of a double click are usually less than half a second apart. This leaves room for slower hands.
const doubleClick = 1_000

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
  const canOrder = product.isAvailable || hasUnansweredOrder(product.id, customer.status === 'signedIn' ? customer.id : undefined)
  const label = product.isAvailable ? 'Order one' : 'Try order again'

  if (customer.status === 'signedOut') {
    return (
      <>
        {canOrder && (
          <button type="button" className={buttonStyle} onClick={customer.signIn}>
            Sign in to order
          </button>
        )}
        {/* This click is what signed them out: their session had ended. The ID of the order is still there. */}
        {order.error instanceof ApiError && order.error.status === 401 && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            You were signed out before the order was confirmed. Sign in and try again: you won’t get it twice.
          </p>
        )}
      </>
    )
  }

  return (
    <div>
      {canOrder && (
        <button
          type="button"
          className={buttonStyle}
          aria-label={`${label} ${product.name}`}
          disabled={order.isPending}
          onClick={() => {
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
