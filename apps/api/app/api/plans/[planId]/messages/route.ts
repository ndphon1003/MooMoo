import { listPlanMessages, sendPlanMessage } from '@/features/groups';
import { readBody, requireUserId } from '@/features/users';
import { privateRoute as route } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 20;
type Context = { params: Promise<{ planId: string }> };

export const GET = route(async (req: Request, { params }: Context) =>
  listPlanMessages(requireUserId(req), (await params).planId, new URL(req.url).searchParams, req.signal),
);

export const POST = route(async (req: Request, { params }: Context) =>
  Response.json(await sendPlanMessage(requireUserId(req), (await params).planId, await readBody(req)), {
    status: 201,
  }),
);
