import { ErrorResponse, UserManager, type User } from 'oidc-client-ts'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { AuthProvider, hasAuthParams, useAuth } from 'react-oidc-context'
import { navigate } from 'wouter/use-browser-location'

import { ApiError } from '@/api/client'
import { reportEvent } from '@/api/sessionEvents'

import { CustomerContext, type Customer } from './customer'
import { oidcSettings, storeUrl, type SignInConfig } from './settings'

/** What the store has to remember while the browser is at Cognito. */
interface Trip {
  page: string
  isReload: boolean
}

// Cognito always returns to the front page, with a code in the address. Go back to where the customer
// was, which also takes the code out of the address.
function returnToPage(answer?: User | ErrorResponse) {
  // Only the page, as text, is what the version before this one saved. Somebody may be at Cognito right now.
  const trip = answer?.state as Trip | string | undefined
  navigate((typeof trip === 'string' ? trip : trip?.page) ?? '/', { replace: true })
}

// The library calls this once for every trip to Cognito that worked, and not when it renews a token.
function arrive(user?: User) {
  returnToPage(user)
  if (!user) return
  const trip = user.state as Partial<Trip> | undefined
  void reportEvent(() => Promise.resolve(user.access_token), { kind: trip?.isReload ? 'cameBack' : 'signedIn' })
}

// Set while this tab has a customer. It is not a token, and only means that asking Cognito is worth it.
const wasSignedIn = 'was-signed-in'

/**
 * A reload loses the tokens, but Cognito remembers a customer for an hour after they signed in. This asks for
 * new ones without showing a page. Cognito answers "login_required" when it has forgotten the customer.
 */
function useSignInAfterReload(manager: UserManager) {
  const [isAsking, setIsAsking] = useState(() => window.sessionStorage.getItem(wasSignedIn) !== null && !hasAuthParams())

  useEffect(() => {
    // Without the mark, which goes first, a page that fails cannot send the browser back and forth for ever.
    if (!isAsking || window.sessionStorage.getItem(wasSignedIn) === null) return
    window.sessionStorage.removeItem(wasSignedIn)
    // "replace" keeps this trip out of the browser's history, so the back button still works.
    const trip: Trip = { page: window.location.pathname, isReload: true }
    manager.signinRedirect({ prompt: 'none', state: trip, redirectMethod: 'replace' }).catch(() => {
      setIsAsking(false)
    })
  }, [isAsking, manager])

  return isAsking
}

/**
 * The library renews a token a minute before it runs out, but gives up when that fails once, as on a laptop
 * that wakes before its network is back. So a token that has run out is renewed here, when it is needed.
 */
async function validToken(user: User, manager: UserManager) {
  if (!user.expired) return user.access_token
  try {
    const renewed = await manager.signinSilent()
    if (renewed) return renewed.access_token
  } catch (error) {
    // Without an answer from Cognito, the customer stays signed in and can try again.
    if (!(error instanceof ErrorResponse)) throw error
  }
  // Cognito said no: the customer has to sign in again, as when the API refuses the token.
  throw new ApiError(401)
}

function Provider({ config, manager, children }: Readonly<{ config: SignInConfig; manager: UserManager; children: ReactNode }>) {
  const auth = useAuth()
  const isAsking = useSignInAfterReload(manager)
  const isSignedIn = Boolean(auth.user)
  const refusal = auth.error?.innerError
  const forgotten = refusal instanceof ErrorResponse && refusal.error === 'login_required' ? refusal : undefined

  useEffect(() => {
    if (isSignedIn) window.sessionStorage.setItem(wasSignedIn, 'yes')
  }, [isSignedIn])

  useEffect(() => {
    if (forgotten) returnToPage(forgotten)
  }, [forgotten])

  // Every component that asks who the customer is draws again when this object changes, so make a new one
  // only when something in it did.
  const customer = useMemo<Customer>(() => {
    const forget = () => {
      void auth.removeUser()
    }
    const { user } = auth
    if (user) {
      return {
        status: 'signedIn',
        name: user.profile.email ?? 'Signed in',
        getToken: () => validToken(user, manager),
        forget,
        signOut: () => {
          window.sessionStorage.removeItem(wasSignedIn)
          void reportEvent(() => validToken(user, manager), { kind: 'signedOut' })
          // Cognito's own address for this. It has to forget the customer too, or "Sign in" would let
          // the next person at this computer straight back in.
          const query = new URLSearchParams({ client_id: config.clientId, logout_uri: storeUrl() })
          window.location.assign(`${config.loginUrl}/logout?${query.toString()}`)
        },
      }
    }
    if (auth.isLoading || isAsking) return { status: 'loading' }
    return {
      status: 'signedOut',
      // Being forgotten after an hour is normal, and no failure to tell them about.
      failed: auth.error !== undefined && !forgotten,
      signIn: () => {
        const trip: Trip = { page: window.location.pathname, isReload: false }
        void auth.signinRedirect({ state: trip })
      },
    }
  }, [auth, config, manager, isAsking, forgotten])

  return <CustomerContext value={customer}>{children}</CustomerContext>
}

export function CognitoCustomer({ config, children }: Readonly<{ config: SignInConfig; children: ReactNode }>) {
  const [manager] = useState(() => new UserManager(oidcSettings(config)))
  return (
    <AuthProvider userManager={manager} onSigninCallback={arrive}>
      <Provider config={config} manager={manager}>{children}</Provider>
    </AuthProvider>
  )
}
