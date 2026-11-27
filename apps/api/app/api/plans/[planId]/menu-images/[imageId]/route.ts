import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { getMenuImage, uploadLocalImage } from '@/features/menus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string; imageId: string }> };
export const PUT = route(async (req: Request, { params }: Context) => {
  const { planId, imageId } = await params;
  return uploadLocalImage(requireUserId(req), planId, imageId, req);
});
export const GET = route(async (req: Request, { params }: Context) => {
  const { planId, imageId } = await params;
  const image = await getMenuImage(requireUserId(req), planId, imageId);
  return new Response(new Uint8Array(image.bytes), {
    headers: {
      'Content-Type': image.mime,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
