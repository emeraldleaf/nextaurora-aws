import type { ReactNode } from 'react'

import { CustomerContext, type Customer } from './customer'

const ignore = () => undefined

// The API on a developer's machine treats every request as this one customer, whatever the token.
const customer: Customer = {
  status: 'signedIn',
  id: 'local',
  name: 'Local customer',
  getToken: () => Promise.resolve('local'),
  signOut: ignore,
  forget: ignore,
}

/** Used by "npm run dev" only. A build leaves it out. */
export function LocalCustomer({ children }: Readonly<{ children: ReactNode }>) {
  return <CustomerContext value={customer}>{children}</CustomerContext>
}
