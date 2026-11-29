import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { uploadBillImage } from '@/features/bills';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string }> };
export const POST = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId } = await params;
  const query = new URL(req.url).searchParams;
  const bill = await uploadBillImage(
    userId,
    planId,
    query.get('orderId') ?? '',
    query.get('requestId') ?? '',
    req,
  );
  return Response.json(bill, { status: 201 });
});
