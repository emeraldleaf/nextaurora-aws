import { ErrorResponse, UserManager, type User } from 'oidc-client-ts'
import { useMemo, useState, type ReactNode } from 'react'
import { AuthProvider, useAuth } from 'react-oidc-context'
import { navigate } from 'wouter/use-browser-location'

import { ApiError } from '@/api/client'

import { CustomerContext, type Customer } from './customer'
import { oidcSettings, storeUrl, type SignInConfig } from './settings'

// Cognito always returns to the front page, with a code in the address. Go back to where the customer
// was, which also takes the code out of the address.
function returnToPage(user?: User) {
  const page = user?.state
  navigate(typeof page === 'string' ? page : '/', { replace: true })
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
          // Cognito's own address for this. It has to forget the customer too, or "Sign in" would let
          // the next person at this computer straight back in.
          const query = new URLSearchParams({ client_id: config.clientId, logout_uri: storeUrl() })
          window.location.assign(`${config.loginUrl}/logout?${query.toString()}`)
        },
      }
    }
    if (auth.isLoading) return { status: 'loading' }
    return {
      status: 'signedOut',
      failed: auth.error !== undefined,
      signIn: () => {
        void auth.signinRedirect({ state: window.location.pathname })
      },
    }
  }, [auth, config, manager])

  return <CustomerContext value={customer}>{children}</CustomerContext>
}

export function CognitoCustomer({ config, children }: Readonly<{ config: SignInConfig; children: ReactNode }>) {
  const [manager] = useState(() => new UserManager(oidcSettings(config)))
  return (
    <AuthProvider userManager={manager} onSigninCallback={returnToPage}>
      <Provider config={config} manager={manager}>{children}</Provider>
    </AuthProvider>
  )
}
