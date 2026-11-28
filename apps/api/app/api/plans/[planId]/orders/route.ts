import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { listOrders } from '@/features/orders';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string }> };
export const GET = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId } = await params;
  return listOrders(userId, planId);
});
