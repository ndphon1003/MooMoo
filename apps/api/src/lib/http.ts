// Shared helpers for route handlers in app/api. Features throw HttpError; route() turns it into JSON.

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
      return result instanceof Response ? result : Response.json(result);
    } catch (e) {
      if (e instanceof HttpError) {
        return Response.json({ error: { code: e.code, message: e.message } }, { status: e.status });
      }
      console.error(e);
      return Response.json({ error: { code: 'internal', message: 'Something went wrong' } }, { status: 500 });
    }
  };
}
