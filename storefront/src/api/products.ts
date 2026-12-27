import { queryOptions } from '@tanstack/react-query'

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

// The store and the API share one address, so a path is enough and the API needs no CORS settings.
async function getProducts(path: string, signal: AbortSignal): Promise<Product[]> {
  const response = await fetch(path, { signal })
  if (!response.ok) throw new Error(`The API answered ${String(response.status)}`)
  return (await response.json()) as Product[]
}

export function productsQuery(search: string) {
  return queryOptions({
    queryKey: ['products', search],
    queryFn: ({ signal }) =>
      getProducts(search ? `/api/v1/products/search?query=${encodeURIComponent(search)}` : '/api/v1/products', signal),
  })
}
