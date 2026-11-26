import { route } from '@/lib/http';
import { getProfile, readBody, requireUserId, updateProfile } from '@/features/users';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = route(async (req: Request) => getProfile(requireUserId(req)));
export const PATCH = route(async (req: Request) => updateProfile(requireUserId(req), await readBody(req)));
