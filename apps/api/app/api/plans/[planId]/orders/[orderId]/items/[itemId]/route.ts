import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { updateItem, deleteItem } from '@/features/orders';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string; orderId: string; itemId: string }> };
export const PATCH = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId, orderId, itemId } = await params;
  return updateItem(userId, planId, orderId, itemId, await readBody(req));
});

export const DELETE = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId, orderId, itemId } = await params;
  return deleteItem(userId, planId, orderId, itemId);
});
