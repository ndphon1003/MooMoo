// Shared helpers for route handlers in app/api. Features throw HttpError; route() turns it into JSON.

import { logFailure } from './log';

class CredentialResponseError extends Error {}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string, code = 'bad_request') => new HttpError(400, code, message);
export const notFound = (message: string, code = 'not_found') => new HttpError(404, code, message);
export const conflict = (message: string, code = 'conflict') => new HttpError(409, code, message);

// Fail closed if an endpoint accidentally serializes a password or password hash.
function rejectCredentials(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
    if (normalized === 'password' || normalized === 'passwordhash') {
      throw new CredentialResponseError();
    }
    rejectCredentials(child);
  }
}

type Handler<A extends unknown[]> = (...args: A) => unknown | Promise<unknown>;

/**
 * Wraps a route handler: the handler returns plain data (sent as 200 JSON) or a Response,
 * and any HttpError becomes `{ error: { code, message } }` with its status.
 * Unexpected errors are logged and returned as a generic 500 so internals don't leak.
 */
export function route<A extends unknown[]>(handler: Handler<A>) {
  return async (...args: A): Promise<Response> => {
    try {
      const result = await handler(...args);
      const response = result instanceof Response ? result : Response.json(result);
      if (response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
        rejectCredentials(await response.clone().json());
      }
      return response;
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status >= 500) logFailure('http.route', e, 'http_failure');
        return Response.json({ error: { code: e.code, message: e.message } }, { status: e.status });
      }
      logFailure(
        'http.route',
        e,
        e instanceof CredentialResponseError ? 'credential_response' : 'http_failure',
      );
      return Response.json({ error: { code: 'internal', message: 'Something went wrong' } }, { status: 500 });
    }
  };
}
