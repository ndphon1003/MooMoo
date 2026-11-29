import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { createManualBill, listBills } from '@/features/bills';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string }> };
export const GET = route(async (req: Request, { params }: Context) => {
  const { planId } = await params;
  return listBills(requireUserId(req), planId);
});
export const POST = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId } = await params;
  return Response.json(await createManualBill(userId, planId, await readBody(req)), { status: 201 });
});
