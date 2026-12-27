import { ProductBrowser } from './components/ProductBrowser'

// CloudFront sends every page address here, such as /orders, so unknown ones are answered here too.
function NotFound() {
  return (
    <section className="mx-auto max-w-5xl p-6">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-zinc-600">
        There is nothing at this address.{' '}
        <a href="/" className="underline hover:text-zinc-900">
          See the products
        </a>
      </p>
    </section>
  )
}

export function App() {
  const isHome = ['/', '/index.html'].includes(window.location.pathname)

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 text-zinc-900">
      <header className="border-b border-zinc-200 bg-white px-6 py-4">
        <a href="/" className="text-lg font-semibold">
          NextAurora
        </a>
      </header>
      <main className="flex-1">
        {isHome ? <ProductBrowser /> : <NotFound />}
      </main>
      <footer className="border-t border-zinc-200 px-6 py-4 text-sm text-zinc-600">
        A demo store. Nothing here is for sale.{' '}
        <a href="https://github.com/emeraldleaf/nextaurora-aws" className="underline hover:text-zinc-900">
          See how it is built
        </a>
      </footer>
    </div>
  )
}
