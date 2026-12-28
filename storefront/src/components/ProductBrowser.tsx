import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { maxSearchLength, productsQuery } from '@/api/products'

import { ErrorId } from './ErrorId'
import { ProductGrid } from './ProductGrid'
import { useSettled } from './useSettled'

export function ProductBrowser() {
  const [input, setInput] = useState('')
  // API Gateway allows about five requests a second for all visitors together, so search when the
  // typing pauses and not on every key.
  const search = useSettled(input.trim(), 300)
  const {
    data: products,
    error,
    isPlaceholderData,
  } = useQuery({ ...productsQuery(search), placeholderData: keepPreviousData })
  // The previous products stay on screen while a new search runs. An empty previous result must not:
  // it would say that the new search found nothing, before the answer is there.
  const isWaiting = !products || (isPlaceholderData && products.length === 0)

  return (
    <section className="mx-auto max-w-5xl p-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Products</h1>
        <input
          type="search"
          value={input}
          onChange={(e) => {
            setInput(e.target.value)
          }}
          maxLength={maxSearchLength}
          placeholder="Search products…"
          aria-label="Search products"
          className="w-72 rounded-md border border-zinc-400 bg-white px-3 py-2 text-sm"
        />
      </div>

      {error ? (
        <p role="alert" className="text-red-700">
          Couldn&apos;t load products. Please try again in a minute.
          <ErrorId error={error} />
        </p>
      ) : isWaiting ? (
        <p role="status" className="text-zinc-600">
          Loading products…
        </p>
      ) : products.length === 0 ? (
        <p role="status" className="text-zinc-600">
          {search ? `No products match “${search}”.` : 'No products yet.'}
        </p>
      ) : (
        <ProductGrid products={products} />
      )}
    </section>
  )
}
