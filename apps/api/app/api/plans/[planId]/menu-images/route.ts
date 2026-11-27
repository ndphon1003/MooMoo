import { privateRoute as route } from '@/lib/http';
import { readBody, requireUserId } from '@/features/users';
import { startImageUpload, uploadFormImage } from '@/features/menus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Context = { params: Promise<{ planId: string }> };
export const POST = route(async (req: Request, { params }: Context) => {
  const userId = requireUserId(req);
  const { planId } = await params;
  const multipart = /^multipart\/form-data(?:;|$)/i.test(req.headers.get('content-type') ?? '');
  const result = multipart
    ? await uploadFormImage(userId, planId, req)
    : await startImageUpload(userId, planId, await readBody(req));
  return Response.json(result, { status: 201 });
});
