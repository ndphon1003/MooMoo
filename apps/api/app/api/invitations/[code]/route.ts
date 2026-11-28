import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { previewInvitation } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = route(async (req: Request, { params }: { params: Promise<{ code: string }> }) =>
  previewInvitation(requireUserId(req), (await params).code),
);
