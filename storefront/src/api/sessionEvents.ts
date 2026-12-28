import { signedInHeaders } from './signedIn'

export interface SessionEvent {
  kind: 'signedIn' | 'cameBack' | 'signedOut' | 'sawError'
  /** Only for an error: which one. It ends up in the log, so nothing about the customer belongs here. */
  detail?: string
}

/**
 * Tells the API what only the browser knows, for the log of this customer's session. When somebody asks for
 * help, the owner can then see what happened to them, in order. See CustomerSession.cs.
 */
export async function reportEvent(getToken: () => Promise<string>, event: SessionEvent) {
  try {
    await fetch('/api/v1/session-events', {
      method: 'POST',
      headers: { ...(await signedInHeaders(getToken)), 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
      // The browser still sends it when the page is on its way out, as it is after "Sign out".
      keepalive: true,
    })
  } catch {
    // The customer has no use for this, so it must never get in their way.
  }
}

const reported = new Set<string>()

/** React may draw an error many times. The session needs it once. */
export function reportSeenError(getToken: () => Promise<string>, detail: string) {
  if (reported.has(detail)) return
  reported.add(detail)
  void reportEvent(getToken, { kind: 'sawError', detail })
}
