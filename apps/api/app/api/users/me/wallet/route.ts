import { route } from '@/lib/http';
import { getWallet, requireUserId } from '@/features/users';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = route(async (req: Request) => getWallet(requireUserId(req)));
