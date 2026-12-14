export class ApiError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
    this.code = code
  }
}

export async function api(path, { method = 'GET', body, signal, idempotencyKey } = {}) {
  const headers = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
  const response = await fetch('/api' + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  let result
  try { result = await response.json() } catch { throw new ApiError(response.status, 'invalid_response') }
  if (!response.ok) throw new ApiError(response.status, result?.code || result?.error || 'request_failed')
  return result
}
