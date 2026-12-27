import type { Product } from '@/api/products'

function formatPrice(amount: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount)
}

export function ProductGrid({ products }: Readonly<{ products: Product[] }>) {
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {products.map((product) => (
        <li key={product.id} className="rounded-lg border border-zinc-200 bg-white p-4 shadow-sm">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-medium">{product.name}</h2>
            <span className="text-sm font-semibold whitespace-nowrap">{formatPrice(product.price, product.currency)}</span>
          </div>
          <p className="mt-1 line-clamp-2 text-sm text-zinc-600">{product.description}</p>
          <p className="mt-2 text-xs text-zinc-600">
            {product.category} ·{' '}
            {product.isAvailable ? (
              `${String(product.stockQuantity)} in stock`
            ) : (
              <span className="text-red-700">Unavailable</span>
            )}
          </p>
        </li>
      ))}
    </ul>
  )
}
