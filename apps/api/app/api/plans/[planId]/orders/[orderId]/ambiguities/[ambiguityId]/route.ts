import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { resolveAmbiguity } from '@/features/orders';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string; orderId: string; ambiguityId: string }> };
export const PATCH = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId, orderId, ambiguityId } = await params;
  return resolveAmbiguity(userId, planId, orderId, ambiguityId, await readBody(req));
});
