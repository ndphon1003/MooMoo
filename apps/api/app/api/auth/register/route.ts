import { route } from '@/lib/http';
import { readBody, register } from '@/features/users';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = route(async (req: Request) => {
  const result = await register(await readBody(req));
  return Response.json(result, { status: 201 });
});
