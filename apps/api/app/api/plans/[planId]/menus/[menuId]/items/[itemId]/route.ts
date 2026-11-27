import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { updateItem, deleteItem } from '@/features/menus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string; menuId: string; itemId: string }> };
export const PATCH = route(async (req: Request, { params }: Context) => {
  const { planId, menuId, itemId } = await params;
  return updateItem(requireUserId(req), planId, menuId, itemId, await readBody(req));
});
export const DELETE = route(async (req: Request, { params }: Context) => {
  const { planId, menuId, itemId } = await params;
  return deleteItem(requireUserId(req), planId, menuId, itemId);
});
