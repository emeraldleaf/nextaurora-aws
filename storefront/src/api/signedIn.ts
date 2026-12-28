// When this customer's session started: the time of their sign-in, as Cognito wrote it. It is not a token.
// Loading the page again makes Cognito write a new time, so without this every reload would look like a
// new session in the log. The browser forgets it when the tab closes.
const key = 'was-signed-in'

export const sessionStart = {
  read: () => window.sessionStorage.getItem(key),
  keep: (time: string) => {
    window.sessionStorage.setItem(key, time)
  },
  forget: () => {
    window.sessionStorage.removeItem(key)
  },
}

/** For every request that needs a signed-in customer: who they are, and which session it belongs to. */
export async function signedInHeaders(getToken: () => Promise<string>): Promise<Record<string, string>> {
  // Read before waiting for the token. Signing out forgets it in the meantime.
  const started = sessionStart.read()
  const authorization = { Authorization: `Bearer ${await getToken()}` }
  // CustomerSession.cs checks it against the token.
  return started === null ? authorization : { ...authorization, 'Session-Started': started }
}
