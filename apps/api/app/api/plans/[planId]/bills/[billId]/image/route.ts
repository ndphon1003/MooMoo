import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { getBillImage } from '@/features/bills';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string; billId: string }> };
export const GET = route(async (req: Request, { params }: Context) => {
  const { planId, billId } = await params;
  const image = await getBillImage(requireUserId(req), planId, billId);
  return new Response(new Uint8Array(image.bytes), {
    headers: {
      'Content-Type': image.mime,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
