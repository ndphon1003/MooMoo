import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { extractMenu } from '@/features/menus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string }> };
export const maxDuration = 90;
export const POST = route(async (req: Request, { params }: Context) =>
  Response.json(await extractMenu(requireUserId(req), (await params).planId, await readBody(req)), {
    status: 201,
  }),
);
