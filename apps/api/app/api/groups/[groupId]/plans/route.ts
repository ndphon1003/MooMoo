import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { createPlan, listPlans } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ groupId: string }> };

export const GET = route(async (req: Request, { params }: Context) => ({
  plans: await listPlans(requireUserId(req), (await params).groupId),
}));

export const POST = route(async (req: Request, { params }: Context) =>
  Response.json(await createPlan(requireUserId(req), (await params).groupId, await readBody(req)), {
    status: 201,
  }),
);
