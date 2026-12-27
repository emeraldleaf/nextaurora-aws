import { createContext, useContext } from 'react'

export interface SignedInCustomer {
  status: 'signedIn'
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

export const CustomerContext = createContext<Customer>({ status: 'unavailable' })

export function useCustomer() {
  return useContext(CustomerContext)
}
