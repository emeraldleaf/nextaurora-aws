import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { ApiError } from '@/api/client'
import { ordersQuery, type Order } from '@/api/orders'
import { useCustomer, type SignedInCustomer } from '@/customer/customer'
import { formatPrice } from '@/formatPrice'

import { CancelOrder } from './CancelOrder'
import { ErrorId } from './ErrorId'

export function Orders() {
  const customer = useCustomer()
  const heading = useRef<HTMLHeadingElement>(null)
  const [isCancelUnconfirmed, setIsCancelUnconfirmed] = useState(false)

  return (
    <section className="mx-auto max-w-5xl p-6">
      <h1 ref={heading} tabIndex={-1} className="mb-6 text-2xl font-semibold">Your orders</h1>
      {customer.status === 'signedIn' ? (
        <OrderList
          customer={customer}
          onSignedOut={() => {
            setIsCancelUnconfirmed(true)
            // The list goes now, and with it the place of somebody who uses the keyboard.
            heading.current?.focus()
          }}
        />
      ) : customer.status === 'signedOut' ? (
        <>
          {isCancelUnconfirmed && (
            <p role="alert" className="mb-3 text-red-700">
              You were signed out before the cancellation was confirmed. Check the order after you sign in.
            </p>
          )}
          <p className="text-zinc-600">
            <button type="button" className="underline hover:text-zinc-900" onClick={customer.signIn}>
              Sign in
            </button>{' '}
            to see your orders.
          </p>
        </>
      ) : (
        <p role="status" className="text-zinc-600">
          {customer.status === 'loading' ? 'Signing in…' : 'You can’t sign in right now. Loading the page again may help.'}
        </p>
      )}
    </section>
  )
}

interface ListProps {
  customer: SignedInCustomer
  /** Called when the session ended while the customer was cancelling an order. */
  onSignedOut: () => void
}

function OrderList({ customer, onSignedOut }: Readonly<ListProps>) {
  const { data: orders, error } = useQuery(ordersQuery(customer.getToken))
  const isRefused = error instanceof ApiError && error.status === 401
  const { forget } = customer

  // An Effect, because no click leads here: the list loads by itself, and its answer signs the customer out.
  useEffect(() => {
    if (isRefused) forget()
  }, [isRefused, forget])

  const failure = error && (
    <p role="alert" className="mb-3 text-red-700">
      {orders ? "Couldn't check for changes. This list may be out of date." : "Couldn't load your orders. Please try again in a minute."}
      <ErrorId error={error} />
    </p>
  )
  if (!orders) {
    return failure ?? (
      <p role="status" className="text-zinc-600">
        Loading your orders…
      </p>
    )
  }

  return (
    <>
      {/* Orders that are already there stay when loading them again fails, with what became of a cancellation. */}
      {failure}
      {orders.length === 0 ? <p className="text-zinc-600">You haven&apos;t ordered anything yet.</p> : <OrderCards orders={orders} customer={customer} onSignedOut={onSignedOut} />}
    </>
  )
}

function OrderCards({ orders, customer, onSignedOut }: Readonly<ListProps & { orders: Order[] }>) {
  return (
    <>
      <p className="mb-3 text-sm text-zinc-600">Newest first</p>
      <ul className="space-y-4">
        {orders.map((order) => (
          <li key={order.id} className="rounded-lg border border-zinc-200 bg-white p-4 shadow-sm">
            <div className="flex items-baseline justify-between gap-2">
              <h2 id={`order-${order.id}`} tabIndex={-1} className="font-medium">
                Order {order.id.slice(0, 8)}
              </h2>
              <span className="text-sm font-semibold">{formatPrice(order.total, order.currency)}</span>
            </div>
            <p className="text-sm text-zinc-600">
              {new Date(order.placedAt).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}
            </p>
            <ul className="mt-1 text-sm text-zinc-600">
              {order.lines.map((line) => (
                <li key={line.productId}>
                  {line.quantity} × {line.productName}
                </li>
              ))}
            </ul>
            {order.cancelledAt ? (
              <p className="mt-3 text-sm text-red-700">Cancelled</p>
            ) : (
              <CancelOrder order={order} customer={customer} describedBy={`order-${order.id}`} onSignedOut={onSignedOut} />
            )}
          </li>
        ))}
      </ul>
    </>
  )
}
