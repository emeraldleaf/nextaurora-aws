import { InMemoryWebStorage, WebStorageStateStore, type UserManagerSettings } from 'oidc-client-ts'

/** What the deployment writes to /config.json. */
export interface SignInConfig {
  clientId: string
  issuer: string
  loginUrl: string
}

/** Null when it cannot be read. The products still work then, and the page waits for this, so not for long. */
export async function loadSignInConfig(): Promise<SignInConfig | null> {
  try {
    // Signing in needs this storage. A browser that blocks it throws an error here, not later on the page.
    window.sessionStorage.getItem('')
    const response = await fetch('/config.json', { signal: AbortSignal.timeout(5_000) })
    return response.ok ? ((await response.json()) as SignInConfig) : null
  } catch {
    return null
  }
}

// Cognito accepts exactly this address, to the slash at the end.
export const storeUrl = () => `${window.location.origin}/`

export function oidcSettings({ clientId, issuer, loginUrl }: SignInConfig): UserManagerSettings {
  return {
    authority: issuer,
    client_id: clientId,
    redirect_uri: storeUrl(),
    scope: 'openid email',
    // Written out, so the browser needs no extra request, and no permission to call another site.
    metadata: {
      issuer,
      authorization_endpoint: `${loginUrl}/oauth2/authorize`,
      token_endpoint: `${loginUrl}/oauth2/token`,
      revocation_endpoint: `${loginUrl}/oauth2/revoke`,
    },
    // Tokens stay in memory. Browser storage can be read by any script that gets into the page. A
    // reload loses them. Cognito remembers the customer for an hour, so the page then asks it for new ones.
    userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
    // Keeps the time of the sign-in, which the library would leave out. The session in the log starts there.
    filterProtocolClaims: false,
    // What has to survive the trip to the sign-in page: random values that work once, the customer's page
    // and the start of their session. No token.
    stateStore: new WebStorageStateStore({ store: window.sessionStorage }),
  }
}
