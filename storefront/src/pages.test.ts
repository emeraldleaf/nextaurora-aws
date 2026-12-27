import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

import { expect, it } from 'vitest'

// The function that CloudFront runs before it looks for a page. Nothing else runs it before it is live.
const code = readFileSync('../infra/app/modules/storefront/pages.js', 'utf8')

function send(uri: string) {
  const event = { request: { uri } }
  return (runInNewContext(`${code}; handler(event)`, { event }) as { uri: string }).uri
}

it.each(['/', '/nope', '/orders/7', '/orders/'])('opens the store at %s', (address) => {
  expect(send(address)).toBe('/index.html')
})

it.each(['/index.html', '/favicon.svg', '/assets/index-a1.js'])('leaves the file %s as it is', (file) => {
  expect(send(file)).toBe(file)
})
