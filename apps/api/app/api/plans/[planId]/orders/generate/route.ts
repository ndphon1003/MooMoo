import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { generateOrder } from '@/features/orders';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string }> };
export const POST = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId } = await params;
  return generateOrder(userId, planId, req.body ? await readBody(req) : {}, undefined, req.signal);
});
