import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { ApiError } from '@/api/client'
import { cancelOrder, ordersKey, ordersQuery, sendingAnOrder, type Order } from '@/api/orders'
import { productsKey } from '@/api/products'
import type { SignedInCustomer } from '@/customer/customer'

import { ErrorId } from './ErrorId'

export function CancelOrder({ order, customer, describedBy }: Readonly<{ order: Order; customer: SignedInCustomer; describedBy: string }>) {
  const queryClient = useQueryClient()
  const [isAsking, setIsAsking] = useState(false)
  const cancel = useMutation({
    ...sendingAnOrder,
    mutationFn: () => cancelOrder(customer.getToken, order),
    onSuccess: (cancelled) => {
      // The buttons go now, and with them the place of somebody who uses the keyboard.
      document.getElementById(describedBy)?.focus()
      // From the answer itself, so it is right even when the list below cannot be loaded again.
      queryClient.setQueryData(ordersQuery(customer.getToken).queryKey, (list) => list?.map((o) => (o.id === cancelled.id ? cancelled : o)))
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401) customer.forget()
    },
    // Without an answer, the new list may show that it worked. So it waits for that before it says it failed.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: productsKey })
      return queryClient.invalidateQueries({ queryKey: ordersKey })
    },
  })

  return (
    <div className="mt-3 text-sm">
      {/* One button with two meanings, so a double click asks and takes it back, and never cancels. */}
      <button
        type="button"
        className="underline hover:text-zinc-600 disabled:opacity-50"
        aria-describedby={describedBy}
        disabled={cancel.isPending}
        onClick={() => {
          setIsAsking(!isAsking)
        }}
      >
        {isAsking ? 'Keep the order' : 'Cancel order'}
      </button>
      {isAsking && (
        <button
          type="button"
          className="ml-4 text-red-700 underline hover:text-red-900 disabled:opacity-50"
          aria-describedby={describedBy}
          disabled={cancel.isPending}
          onClick={() => {
            cancel.mutate()
          }}
        >
          {cancel.isPending ? 'Cancelling…' : 'Yes, cancel it'}
        </button>
      )}
      {cancel.isError && (
        <p role="alert" className="mt-2 text-red-700">
          Couldn’t confirm that the order was cancelled. You can safely try again.
          <ErrorId error={cancel.error} />
        </p>
      )}
    </div>
  )
}
