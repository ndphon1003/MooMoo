import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { acceptInvitation } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = route(async (req: Request, { params }: { params: Promise<{ code: string }> }) =>
  acceptInvitation(requireUserId(req), (await params).code),
);
