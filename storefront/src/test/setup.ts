import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, expect } from 'vitest'

export const server = setupServer()

// A request that the test did not expect is a mistake, in the test or in the page. It gets no answer, but
// the page may take that for a bad network and carry on. So write it down, and fail the test at the end.
const unexpected: string[] = []
server.events.on('request:unhandled', ({ request }) => {
  unexpected.push(`${request.method} ${request.url}`)
})

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' })
})
afterEach(() => {
  cleanup()
  server.resetHandlers()
  expect(unexpected.splice(0), 'requests that the test did not expect').toEqual([])
})
afterAll(() => {
  server.close()
})
