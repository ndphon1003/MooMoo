import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { getGroupDebts } from '@/features/debts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = route(async (req: Request, { params }: { params: Promise<{ groupId: string }> }) =>
  getGroupDebts(requireUserId(req), (await params).groupId),
);
