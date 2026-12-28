import { useEffect } from 'react'

import { ApiError } from '@/api/client'
import { reportSeenError } from '@/api/sessionEvents'
import { useCustomer } from '@/customer/customer'

/**
 * The ID of the request that failed, for a customer who asks for help. With it, the owner finds the reason
 * in the log. It says nothing by itself. Only for failures on our side: after any other error, the
 * customer can do something about it, and an ID would only be in the way.
 */
export function ErrorId({ error }: Readonly<{ error: Error | null }>) {
  const customer = useCustomer()
  const failed = error instanceof ApiError && error.status >= 500 && error.requestId ? error : null

  // Also puts it in the log of their session. A crash or a timeout leaves nothing there by itself.
  useEffect(() => {
    if (failed && customer.status === 'signedIn') {
      reportSeenError(customer.getToken, `request ${failed.requestId ?? ''} answered ${String(failed.status)}`)
    }
  }, [failed, customer])

  return failed && <span className="block text-sm text-zinc-600">Error ID: {failed.requestId}</span>
}
