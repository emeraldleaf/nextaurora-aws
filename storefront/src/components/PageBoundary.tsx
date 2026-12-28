import { Component, type ContextType, type ReactNode } from 'react'

import { reportSeenError } from '@/api/sessionEvents'
import { CustomerContext } from '@/customer/customer'

/**
 * Catches an error that happens while a page is drawn. Without this, React removes everything on the
 * screen, the header too, and leaves a white page. Errors in a click or a request do not come here.
 *
 * A class, because React has no hook for this.
 */
export class PageBoundary extends Component<Readonly<{ children: ReactNode }>, { hasFailed: boolean }> {
  static override contextType = CustomerContext
  declare context: ContextType<typeof CustomerContext>
  override state = { hasFailed: false }

  static getDerivedStateFromError() {
    return { hasFailed: true }
  }

  // The API has no part in this error, so without this only the customer would know about it.
  override componentDidCatch(error: Error) {
    if (this.context.status === 'signedIn') {
      reportSeenError(this.context.getToken, `page ${window.location.pathname} failed with ${error.name}: ${error.message}`)
    }
  }

  override render() {
    if (!this.state.hasFailed) return this.props.children

    return (
      <p role="alert" className="mx-auto max-w-5xl p-6 text-red-700">
        Something went wrong on this page. Please load it again, or try another one.
      </p>
    )
  }
}
