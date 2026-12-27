import { queryOptions } from '@tanstack/react-query'

import { request } from './client'

// The same fields as ProductDto in src/NextAurora.Catalog.
export interface Product {
  id: string
  name: string
  description: string
  price: number
  currency: string
  category: string
  sellerId: string
  stockQuantity: number
  isAvailable: boolean
}

// The API refuses a longer search.
export const maxSearchLength = 200

export function productsQuery(search: string) {
  return queryOptions({
    queryKey: ['products', search],
    queryFn: ({ signal }) =>
      request<Product[]>(search ? `/api/v1/products/search?query=${encodeURIComponent(search)}` : '/api/v1/products', {
        signal,
      }),
  })
}
