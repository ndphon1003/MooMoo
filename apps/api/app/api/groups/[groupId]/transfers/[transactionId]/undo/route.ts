import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { undoReceived } from '@/features/debts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ groupId: string; transactionId: string }> };
export const POST = route(async (req: Request, { params }: Context) => {
  const { groupId, transactionId } = await params;
  return undoReceived(requireUserId(req), groupId, transactionId);
});
