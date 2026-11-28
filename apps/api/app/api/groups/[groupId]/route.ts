import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { getGroup } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = route(async (req: Request, { params }: { params: Promise<{ groupId: string }> }) =>
  getGroup(requireUserId(req), (await params).groupId),
);
