import { Component, type ReactNode } from 'react'

/**
 * Catches an error that happens while a page is drawn. Without this, React removes everything on the
 * screen, the header too, and leaves a white page. Errors in a click or a request do not come here.
 *
 * A class, because React has no hook for this.
 */
export class PageBoundary extends Component<Readonly<{ children: ReactNode }>, { hasFailed: boolean }> {
  override state = { hasFailed: false }

  static getDerivedStateFromError() {
    return { hasFailed: true }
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
