import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { editBill, getBill } from '@/features/bills';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string; billId: string }> };
export const GET = route(async (req: Request, { params }: Context) => {
  const { planId, billId } = await params;
  return getBill(requireUserId(req), planId, billId);
});
export const PATCH = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId, billId } = await params;
  return editBill(userId, planId, billId, await readBody(req));
});
