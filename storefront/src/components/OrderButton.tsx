import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'wouter'

import { ApiError } from '@/api/client'
import { isWorthRepeating, orderOne } from '@/api/orders'
import type { Product } from '@/api/products'
import { useCustomer } from '@/customer/customer'

const buttonStyle =
  'rounded-md border border-zinc-900 px-3 py-1.5 text-sm font-medium hover:bg-zinc-900 hover:text-white disabled:opacity-50'

export function OrderButton({ product }: Readonly<{ product: Product }>) {
  const customer = useCustomer()
  const queryClient = useQueryClient()
  const order = useMutation({
    mutationFn: (token: string) => orderOne(token, product.id),
    retry: isWorthRepeating,
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401 && customer.status === 'signedIn') customer.forget()
    },
    onSettled: () => {
      // The stock has changed, or was not what the page showed.
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
    },
  })

  if (customer.status === 'signedOut' && product.isAvailable) {
    return (
      <button type="button" className={buttonStyle} onClick={customer.signIn}>
        Sign in to order
      </button>
    )
  }
  if (customer.status !== 'signedIn') return null

  return (
    <div>
      {product.isAvailable && (
        <button
          type="button"
          className={buttonStyle}
          aria-label={`Order one ${product.name}`}
          disabled={order.isPending}
          onClick={() => {
            order.mutate(customer.token)
          }}
        >
          {order.isPending ? 'Ordering…' : 'Order one'}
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
        </p>
      )}
    </div>
  )
}
