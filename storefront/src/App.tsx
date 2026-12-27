import { ProductBrowser } from './components/ProductBrowser'

export function App() {
  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 text-zinc-900">
      <header className="border-b border-zinc-200 bg-white px-6 py-4">
        <span className="text-lg font-semibold">NextAurora</span>
      </header>
      <main className="flex-1">
        <ProductBrowser />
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
