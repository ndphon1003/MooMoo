import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { createPaymentRequests, listPaymentRequests } from '@/features/debts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ groupId: string }> };
export const GET = route(async (req: Request, { params }: Context) =>
  listPaymentRequests(requireUserId(req), (await params).groupId),
);
export const POST = route(async (req: Request, { params }: Context) =>
  Response.json(
    await createPaymentRequests(requireUserId(req), (await params).groupId, await readBody(req)),
    {
      status: 201,
    },
  ),
);
