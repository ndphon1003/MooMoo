import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { reconcileBill } from '@/features/bills';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string; billId: string }> };
export const POST = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId, billId } = await params;
  return reconcileBill(userId, planId, billId, await readBody(req));
});
