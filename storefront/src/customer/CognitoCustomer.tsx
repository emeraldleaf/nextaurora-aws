import type { User } from 'oidc-client-ts'
import { useMemo, type ReactNode } from 'react'
import { AuthProvider, useAuth } from 'react-oidc-context'
import { navigate } from 'wouter/use-browser-location'

import { CustomerContext, type Customer } from './customer'
import { oidcSettings, storeUrl, type SignInConfig } from './settings'

// Cognito always returns to the front page, with a code in the address. Go back to where the customer
// was, which also takes the code out of the address.
function returnToPage(user?: User) {
  const page = user?.state
  navigate(typeof page === 'string' ? page : '/', { replace: true })
}

function Provider({ config, children }: Readonly<{ config: SignInConfig; children: ReactNode }>) {
  const auth = useAuth()

  const customer = useMemo<Customer>(() => {
    const forget = () => {
      void auth.removeUser()
    }
    if (auth.user && !auth.user.expired) {
      return {
        status: 'signedIn',
        name: auth.user.profile.email ?? 'Signed in',
        token: auth.user.access_token,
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
  }, [auth, config])

  return <CustomerContext value={customer}>{children}</CustomerContext>
}

export function CognitoCustomer({ config, children }: Readonly<{ config: SignInConfig; children: ReactNode }>) {
  const settings = useMemo(() => oidcSettings(config), [config])
  return (
    <AuthProvider {...settings} onSigninCallback={returnToPage}>
      <Provider config={config}>{children}</Provider>
    </AuthProvider>
  )
}
