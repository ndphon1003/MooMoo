import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { completePurchases } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string }> };
export const POST = route(async (req: Request, { params }: Context) => {
  return completePurchases(requireUserId(req), (await params).planId, await readBody(req));
});
