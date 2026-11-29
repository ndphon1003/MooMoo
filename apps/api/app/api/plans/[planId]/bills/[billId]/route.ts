import { badRequest, privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { discardBill, editBill, getBill } from '@/features/bills';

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

export const DELETE = route(async (req: Request, { params }: Context) => {
  const { planId, billId } = await params;
  const userId = requireUserId(req);
  const revision = new URL(req.url).searchParams.get('expectedRevision');
  if (!revision || !Number.isFinite(Date.parse(revision))) throw badRequest('expectedRevision is required');
  return discardBill(userId, planId, billId, revision);
});
