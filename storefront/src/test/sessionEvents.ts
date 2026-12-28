import { http, HttpResponse } from 'msw'

import type { SessionEvent } from '@/api/sessionEvents'

import { server } from './setup'

/** Stands in for the API, and keeps what the store tells it about the session. */
export function recordSessionEvents() {
  const events: (SessionEvent & { token: string | null; session: string | null })[] = []
  server.use(
    http.post('/api/v1/session-events', async ({ request }) => {
      const { headers } = request
      events.push({ ...((await request.json()) as SessionEvent), token: headers.get('Authorization'), session: headers.get('Session-Started') })
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return events
}
