import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { createGroup, listGroups } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = route(async (req: Request) => ({ groups: await listGroups(requireUserId(req)) }));
export const POST = route(async (req: Request) =>
  Response.json(await createGroup(requireUserId(req), await readBody(req)), { status: 201 }),
);
