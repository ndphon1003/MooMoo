import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { getTransaction } from '@/features/debts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ groupId: string; transactionId: string }> };
export const GET = route(async (req: Request, { params }: Context) => {
  const { groupId, transactionId } = await params;
  return getTransaction(requireUserId(req), groupId, transactionId);
});
