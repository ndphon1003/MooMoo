import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { createTextMenu } from '@/features/menus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string }> };
export const POST = route(async (req: Request, { params }: Context) => {
  const result = await createTextMenu(requireUserId(req), (await params).planId, await readBody(req));
  return Response.json(result, { status: result.menu ? 201 : 200 });
});
