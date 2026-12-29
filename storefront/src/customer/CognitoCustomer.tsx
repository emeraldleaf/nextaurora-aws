import { ErrorResponse, UserManager, type User } from 'oidc-client-ts'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { AuthProvider, hasAuthParams, useAuth } from 'react-oidc-context'
import { navigate } from 'wouter/use-browser-location'

import { ApiError } from '@/api/client'
import { reportEvent } from '@/api/sessionEvents'
import { sessionStart } from '@/api/signedIn'

import { CustomerContext, type Customer } from './customer'
import { oidcSettings, storeUrl, type SignInConfig } from './settings'

/** What the store has to remember while the browser is at Cognito. */
interface Trip {
  page: string
  isReload: boolean
  /** Only for a reload: the session it belongs to. */
  sessionStart?: string
}

// Cognito always returns to the front page, with a code in the address. Go back to where the customer
// was, which also takes the code out of the address. Without an answer that says where that was, stay on
// the front page.
function returnToPage(state?: unknown) {
  // Only the page, as text, is what the version before this one saved. Somebody may be at Cognito right now.
  const trip = state as Trip | string | undefined
  navigate((typeof trip === 'string' ? trip : trip?.page) ?? '/', { replace: true })
}

// The library calls this once for every trip to Cognito that worked, and not when it renews a token.
function arrive(user?: User) {
  returnToPage(user?.state)
  if (!user) return
  const trip = user.state as Partial<Trip> | undefined
  // Before anything is sent, so that the first request is part of the session too.
  sessionStart.keep(trip?.sessionStart ?? String(user.profile.auth_time))
  void reportEvent(() => Promise.resolve(user.access_token), { kind: trip?.isReload ? 'cameBack' : 'signedIn' })
}

/**
 * A reload loses the tokens, but Cognito remembers a customer for an hour after they signed in. In a tab that
 * had a customer, this asks for new ones without showing a page. Cognito answers "login_required" when it has
 * forgotten them.
 */
function useSignInAfterReload(manager: UserManager) {
  const [isAsking, setIsAsking] = useState(() => sessionStart.read() !== null && !hasAuthParams())

  useEffect(() => {
    const started = sessionStart.read()
    if (!isAsking || started === null) return
    // Forgotten first, so a page that fails cannot send the browser back and forth for ever. The trip has it.
    sessionStart.forget()
    // "replace" keeps this trip out of the browser's history, so the back button still works.
    const trip: Trip = { page: window.location.pathname, isReload: true, sessionStart: started }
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

// Every open tab has tokens of its own, so signing out in one of them has to reach the others too. Opened only
// when somebody can sign in: a browser that blocks storage refuses it, and the store has to start there too.
let channel: BroadcastChannel | undefined
const signOuts = () => (channel ??= new BroadcastChannel('signed-out'))

// Who has been signed out. The click on "Sign out" and the Effect in useSignedOut can both come with the same one.
const ended = new WeakSet<User>()

/** Leaves no way back in for the next person at this computer. */
function endSession(user: User | null | undefined, manager: UserManager) {
  if (user && !ended.has(user)) {
    ended.add(user)
    // Once for each session. A token that arrives after its end has to go too, but is no second sign-out.
    if (sessionStart.read() !== null) {
      // With the token as it is. Renewing it here could finish after the customer is gone, and bring them back.
      void reportEvent(() => Promise.resolve(user.access_token), { kind: 'signedOut' })
    }
    void revokeRefreshToken(user, manager)
    // Also when the page is on its way out: the browser may keep it, and show it again for the Back button.
    void manager.removeUser()
  }
  // Also in a tab whose token was refused before. It would still sign in whoever is next.
  sessionStart.forget()
}

/**
 * Cognito's sign-out page leaves tokens alone, and this one gets new tokens for up to 8 hours. API Gateway
 * cannot take back the token it got last, so that one still works until it runs out.
 */
async function revokeRefreshToken({ refresh_token: token }: User, { settings }: UserManager) {
  const address = settings.metadata?.revocation_endpoint
  if (!token || !address) return
  try {
    // "keepalive" lets the browser finish this while it leaves the page.
    await fetch(address, { method: 'POST', body: new URLSearchParams({ token, client_id: settings.client_id }), keepalive: true })
  } catch {
    // The customer wants to leave, and must not be kept here by a bad network.
  }
}

/** Whether the customer signed out since this page was loaded, here or in another tab. */
function useSignedOut(manager: UserManager) {
  const { user } = useAuth()
  const [isOver, setIsOver] = useState(false)

  useEffect(() => {
    const onSignOut = () => {
      setIsOver(true)
    }
    signOuts().addEventListener('message', onSignOut)
    return () => {
      signOuts().removeEventListener('message', onSignOut)
    }
  }, [])

  // Runs again for a customer who arrives later: Cognito's answer to a sign-in or a renewal may still have been
  // on its way. Whoever signs in after this does it on a new page, because Cognito's page comes in between.
  useEffect(() => {
    if (isOver) endSession(user, manager)
  }, [isOver, user, manager])

  return [isOver, setIsOver] as const
}

function Provider({ config, manager, children }: Readonly<{ config: SignInConfig; manager: UserManager; children: ReactNode }>) {
  const auth = useAuth()
  const isAsking = useSignInAfterReload(manager)
  const [isOver, setIsOver] = useSignedOut(manager)
  const { error } = auth
  const answer = error?.innerError instanceof ErrorResponse ? error.innerError : undefined
  const isBackWithError = error?.source === 'signinCallback'

  // The code in the address works once. Left there, loading the page again would fail as well.
  useEffect(() => {
    if (isBackWithError) returnToPage(answer?.state)
  }, [isBackWithError, answer])

  // Every component that asks who the customer is draws again when this object changes, so make a new one
  // only when something in it did.
  const customer = useMemo<Customer>(() => {
    const forget = () => {
      void auth.removeUser()
    }
    const { user } = auth
    // Nothing of a customer who signed out, not even until this tab has let go of them.
    if (user && !isOver) {
      return {
        status: 'signedIn',
        id: user.profile.sub,
        name: user.profile.email ?? 'Signed in',
        getToken: () => validToken(user, manager),
        forget,
        signOut: () => {
          endSession(user, manager)
          setIsOver(true)
          signOuts().postMessage('')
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
      // Being forgotten is normal, and no failure to tell them about: after a reload once an hour has passed,
      // and in an open tab once 8 hours have, when Cognito no longer renews the token.
      failed: error !== undefined && error.source !== 'renewSilent' && answer?.error !== 'login_required',
      signIn: () => {
        const trip: Trip = { page: window.location.pathname, isReload: false }
        void auth.signinRedirect({ state: trip })
      },
    }
  }, [auth, config, manager, isAsking, isOver, setIsOver, error, answer])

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
