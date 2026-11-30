import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { getDebtDetails } from '@/features/debts';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const GET = route(async (req: Request, { params }: { params: Promise<{ groupId: string }> }) => {
  const query = new URL(req.url).searchParams;
  return getDebtDetails(
    requireUserId(req),
    (await params).groupId,
    query.get('planId') || undefined,
    query.get('memberId') || undefined,
  );
});
