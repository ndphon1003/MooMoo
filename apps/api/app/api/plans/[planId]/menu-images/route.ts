import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { startImageUpload } from '@/features/menus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string }> };
export const POST = route(async (req: Request, { params }: Context) =>
  Response.json(await startImageUpload(requireUserId(req), (await params).planId, await readBody(req)), {
    status: 201,
  }),
);
