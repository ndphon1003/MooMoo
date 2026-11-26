import { route } from '@/lib/http';
import { login, readBody } from '@/features/users';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = route(async (req: Request) => login(await readBody(req)));
