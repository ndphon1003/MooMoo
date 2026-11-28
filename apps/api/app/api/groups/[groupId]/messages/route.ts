import { listGroupMessages, sendGroupMessage } from '@/features/groups';
import { readBody, requireUserId } from '@/features/users';
import { privateRoute as route } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 20;
type Context = { params: Promise<{ groupId: string }> };

export const GET = route(async (req: Request, { params }: Context) =>
  listGroupMessages(requireUserId(req), (await params).groupId, new URL(req.url).searchParams, req.signal),
);

export const POST = route(async (req: Request, { params }: Context) =>
  Response.json(await sendGroupMessage(requireUserId(req), (await params).groupId, await readBody(req)), {
    status: 201,
  }),
);
