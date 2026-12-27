import { createContext, useContext } from 'react'

/** Who is using the store. Components only know this, and nothing about Cognito. */
export type Customer =
  | { status: 'loading' | 'unavailable' }
  | { status: 'signedOut'; failed: boolean; signIn: () => void }
  | { status: 'signedIn'; name: string; token: string; signOut: () => void; forget: () => void }

export const CustomerContext = createContext<Customer>({ status: 'unavailable' })

export function useCustomer() {
  return useContext(CustomerContext)
}
