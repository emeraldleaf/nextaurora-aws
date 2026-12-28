import { http, HttpResponse } from 'msw'

import type { SessionEvent } from '@/api/sessionEvents'

import { server } from './setup'

/** Stands in for the API, and keeps what the store tells it about the session. */
export function recordSessionEvents() {
  const events: (SessionEvent & { token: string | null })[] = []
  server.use(
    http.post('/api/v1/session-events', async ({ request }) => {
      events.push({ ...((await request.json()) as SessionEvent), token: request.headers.get('Authorization') })
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return events
}
