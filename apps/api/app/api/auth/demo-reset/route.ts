import { route } from '@/lib/http';
import { resetDemo } from '@/features/users';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = route(async (req: Request) => resetDemo(req.headers.get('x-demo-reset-token')));
