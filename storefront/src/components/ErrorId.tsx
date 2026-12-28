import { ApiError } from '@/api/client'

/**
 * The ID of the request that failed, for a customer who asks for help. With it, the owner finds the reason
 * in the log. It says nothing by itself. Only for failures on our side: after any other error, the
 * customer can do something about it, and an ID would only be in the way.
 */
export function ErrorId({ error }: Readonly<{ error: Error | null }>) {
  if (!(error instanceof ApiError) || error.status < 500 || !error.requestId) return null

  return <span className="block text-sm text-zinc-600">Error ID: {error.requestId}</span>
}
