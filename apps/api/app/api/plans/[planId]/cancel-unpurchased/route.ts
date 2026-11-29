import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { cancelUnpurchasedPlan } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string }> };
export const POST = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  return cancelUnpurchasedPlan(userId, (await params).planId, await readBody(req));
});
