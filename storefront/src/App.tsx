import { useEffect, useRef } from 'react'
import { Link, Route, Switch, useLocation } from 'wouter'

import { Orders } from './components/Orders'
import { PageBoundary } from './components/PageBoundary'
import { Privacy } from './components/Privacy'
import { ProductBrowser } from './components/ProductBrowser'
import { useCustomer } from './customer/customer'

// CloudFront sends every page address here, so unknown ones are answered here too.
function NotFound() {
  return (
    <section className="mx-auto max-w-5xl p-6">
      <h1 tabIndex={-1} className="text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-zinc-600">
        There is nothing at this address.{' '}
        <Link href="/" className="underline hover:text-zinc-900">
          See the products
        </Link>
      </p>
    </section>
  )
}

function Account() {
  const customer = useCustomer()

  if (customer.status === 'signedOut') {
    return (
      <>
        {customer.failed && (
          <span role="alert" className="text-red-700">
            Couldn&apos;t sign you in. Please try again.
          </span>
        )}
        <button type="button" className="underline hover:text-zinc-600" onClick={customer.signIn}>
          Sign in
        </button>
        {/* Here as well as at the bottom, so that people see it before they give us their email address. */}
        <Link href="/privacy" className="text-zinc-600 underline hover:text-zinc-900">
          What we keep about you
        </Link>
      </>
    )
  }
  if (customer.status === 'unavailable') {
    return <span className="text-zinc-600">You can’t sign in right now. Loading the page again may help.</span>
  }
  if (customer.status !== 'signedIn') return null

  return (
    <>
      <span className="text-zinc-600">{customer.name}</span>
      <Link href="/orders" className="underline hover:text-zinc-600">
        Your orders
      </Link>
      <button type="button" className="underline hover:text-zinc-600" onClick={customer.signOut}>
        Sign out
      </button>
    </>
  )
}

/**
 * A browser names a new page in the tab, and a screen reader starts to read it. The links here only change what
 * is on the screen, so this does both. The headings have a tabIndex of -1: they can get the focus, but the Tab
 * key does not stop there.
 */
function useNewPage(page: string) {
  const main = useRef<HTMLElement>(null)
  const shown = useRef(page)

  useEffect(() => {
    const heading = main.current?.querySelector('h1')
    document.title = [heading?.textContent, 'NextAurora'].filter(Boolean).join(' · ')
    // The first page came from the browser itself, which leaves the focus at the top.
    if (shown.current === page) return
    shown.current = page
    heading?.focus()
  }, [page])

  return main
}

export function App() {
  const [page] = useLocation()
  const main = useNewPage(page)

  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 text-zinc-900">
      <p className="bg-zinc-900 px-6 py-2 text-center text-sm text-white">
        This is a demo. Orders are not real, nothing is shipped, and no money changes hands.
      </p>
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 bg-white px-6 py-4">
        {/* Links change the page without loading it again, which would forget the customer. */}
        <Link href="/" className="text-lg font-semibold">
          NextAurora
        </Link>
        <nav className="flex flex-wrap items-center gap-4 text-sm">
          <Account />
        </nav>
      </header>
      <main ref={main} className="flex-1">
        {/* A new key means a new start, so an error on one page does not stay when the customer goes to another. */}
        <PageBoundary key={page}>
          <Switch>
            <Route path="/" component={ProductBrowser} />
            <Route path="/index.html" component={ProductBrowser} />
            <Route path="/orders" component={Orders} />
            <Route path="/privacy" component={Privacy} />
            <Route component={NotFound} />
          </Switch>
        </PageBoundary>
      </main>
      <footer className="border-t border-zinc-200 px-6 py-4 text-sm text-zinc-600">
        <a href="https://github.com/emeraldleaf/nextaurora-aws" className="underline hover:text-zinc-900">
          See how it is built
        </a>
        {' · '}
        {/* This link is at the bottom, and a new page keeps the scroll position of the old one. */}
        <Link
          href="/privacy"
          className="underline hover:text-zinc-900"
          onClick={() => {
            window.scrollTo(0, 0)
          }}
        >
          Your data
        </Link>
      </footer>
    </div>
  )
}
