import type { ReactNode } from 'react'

// Everything here has to stay true. The times are settings in infra/app/modules, except the 90 days,
// which are AWS's own.
const kept: { what: string; why: ReactNode; until: string }[] = [
  {
    what: 'Your email address',
    why: 'You sign in with it, and it gets the codes that confirm it is yours.',
    until: 'Until your account is deleted',
  },
  {
    what: 'Your password and authenticator app',
    why: 'Amazon Cognito, the sign-in service, checks them. The store never sees them.',
    until: 'Until your account is deleted',
  },
  {
    what: 'Your orders',
    why: 'To show them to you and to keep the stock right. They are saved under a random ID, without your email address.',
    until: 'As long as the store runs',
  },
  {
    what: 'When you signed in, and from which IP address',
    why: 'Amazon records this to help find misuse.',
    until: '90 days',
  },
  {
    what: 'What you do here while you are signed in',
    why: 'Signing in and out, each request, your orders, and what failed. If you ask for help, it shows what happened. It is saved under your random ID, without your IP address or email address.',
    until: '14 days',
  },
  {
    what: 'How long requests took',
    why: 'Timelines of some requests, to find out what was slow or failed. If you are signed in, they are saved under your session, without your IP address or email address.',
    until: '30 days',
  },
  {
    what: 'Requests from everybody else',
    why: 'To find out why something failed. Nothing in them says who you are.',
    until: '14 days',
  },
]

export function Privacy() {
  return (
    <section className="mx-auto max-w-3xl p-6">
      <h1 tabIndex={-1} className="text-2xl font-semibold">Your data</h1>
      <p className="mt-4">
        This store is a test app, built to show how it works. Nothing is sold or shipped, you never pay, and it never asks for a card
        or an address. An order here is only a record in a database.
      </p>
      <p className="mt-4">
        You can look around without an account. There are no ads and no analytics here, and nothing follows you to other sites, so
        there is no cookie banner either.
      </p>

      <h2 className="mt-8 text-lg font-semibold">What is kept when you create an account</h2>
      <dl className="mt-2 divide-y divide-zinc-200 border-y border-zinc-200">
        {kept.map(({ what, why, until }) => (
          <div key={what} className="py-3">
            <dt className="font-medium">{what}</dt>
            <dd className="text-zinc-600">{why}</dd>
            <dd className="text-sm text-zinc-600">Kept: {until}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4">
        It is stored with Amazon Web Services in Ohio, in the United States. It is not sold, and nobody else gets it. Without it, you
        could not sign in or order.
      </p>

      <h2 className="mt-8 text-lg font-semibold">What is kept in your browser</h2>
      <p className="mt-2">
        Amazon&apos;s sign-in pages set the cookies they need to sign you in. The store remembers when you signed in, to keep
        you signed in and your session together, and which order of yours is still waiting for an answer. It forgets the first when you sign out, and both when you close the tab.
        On the way to the sign-in pages and back, it also keeps a few random values that work once, and the page you were on.
        If you stop halfway, they stay until you close the tab.
      </p>

      <h2 className="mt-8 text-lg font-semibold">See, correct or delete it</h2>
      <p className="mt-2">
        Write to the owner of this store, using the contact details at{' '}
        <a href="https://emeraldleaf.dev/about/" className="underline hover:text-zinc-900">
          emeraldleaf.dev
        </a>
        . Deleting your account removes your email address, password and authenticator app. Your orders stay under their random ID, and
        once the sign-in records are gone too, nothing connects them to you.
      </p>
      <p className="mt-2">If you live in the EU or the UK, you can also complain to your data protection authority.</p>

      <p className="mt-8 text-sm text-zinc-600">Last changed on December 28, 2026.</p>
    </section>
  )
}
