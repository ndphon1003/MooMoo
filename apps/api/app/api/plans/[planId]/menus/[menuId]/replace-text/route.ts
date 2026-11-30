import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { replaceTextMenu } from '@/features/menus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Context = { params: Promise<{ planId: string; menuId: string }> };
export const POST = route(async (req: Request, { params }: Context) => {
  const { planId, menuId } = await params;
  return replaceTextMenu(requireUserId(req), planId, menuId, await readBody(req));
});
