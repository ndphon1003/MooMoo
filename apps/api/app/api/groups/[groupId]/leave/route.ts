import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { leaveGroup } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = route(async (req: Request, { params }: { params: Promise<{ groupId: string }> }) =>
  leaveGroup(requireUserId(req), (await params).groupId),
);
