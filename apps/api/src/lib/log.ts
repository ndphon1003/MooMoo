import { Prisma } from '@prisma/client';

const prismaCodes = new Set(['P1001', 'P1002', 'P2002', 'P2003', 'P2025', 'P2028', 'P2034']);
const categories = new Set(['TypeError', 'RangeError', 'SyntaxError']);

type Event = 'http.route' | 'demo.seed';
type Reason = 'credential_response' | 'http_failure' | 'demo_configuration' | 'demo_scope';

export function logFailure(event: Event, error: unknown, reason?: Reason) {
  // Never serialize the exception, cause, stack, query arguments or request data.
  const code =
    error instanceof Prisma.PrismaClientKnownRequestError && prismaCodes.has(error.code)
      ? error.code
      : undefined;
  const category = error instanceof Error && categories.has(error.name) ? error.name : 'unexpected';
  console.error('[moomoo]', { event, category, ...(code ? { code } : {}), ...(reason ? { reason } : {}) });
}
