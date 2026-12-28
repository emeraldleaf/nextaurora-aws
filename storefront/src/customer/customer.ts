import { createContext, useContext } from 'react'

export interface SignedInCustomer {
  status: 'signedIn'
  id: string
  name: string
  /** Ask again for every request. A token lasts 15 minutes, and this renews one that has run out. */
  getToken: () => Promise<string>
  signOut: () => void
  forget: () => void
}

/** Who is using the store. Components only know this, and nothing about Cognito. */
export type Customer =
  | { status: 'loading' | 'unavailable' }
  | { status: 'signedOut'; failed: boolean; signIn: () => void }
  | SignedInCustomer

// A context, because the header, the products and the orders all need it, and passing it down through every
// component in between would only be noise.
export const CustomerContext = createContext<Customer>({ status: 'unavailable' })

export function useCustomer() {
  return useContext(CustomerContext)
}
