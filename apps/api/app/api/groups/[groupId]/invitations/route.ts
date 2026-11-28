import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { createInvitation } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = route(async (req: Request, { params }: { params: Promise<{ groupId: string }> }) =>
  Response.json(await createInvitation(requireUserId(req), (await params).groupId, new URL(req.url).origin), {
    status: 201,
  }),
);
