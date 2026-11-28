import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { generateOrder } from '@/features/orders';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string; orderId: string }> };
export const POST = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId, orderId } = await params;
  return generateOrder(userId, planId, req.body ? await readBody(req) : {}, orderId, req.signal);
});
