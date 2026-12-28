/** The API answered, but not with what was asked for. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** Why, in words for the customer. Only some answers have it. */
    readonly detail?: string,
    /** API Gateway's ID for the request. The same one is in every log. */
    readonly requestId?: string,
  ) {
    super(`The API answered ${String(status)}`)
  }
}

// The store and the API share one address, so a path is enough and the API needs no CORS settings.
export async function request<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  if (response.ok) return (await response.json()) as T

  // Something between here and the API may have answered, with a page and not with JSON.
  const problem = (await response.json().catch(() => null)) as { detail?: string } | null
  // From the header and not from the answer, because it is also there when the API crashed or ran out of time.
  // On a developer's machine there is no API Gateway, and no ID.
  throw new ApiError(response.status, problem?.detail, response.headers.get('apigw-requestid') ?? undefined)
}
