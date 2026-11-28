import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { listKnownPeople } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = route(async (req: Request) => ({ people: await listKnownPeople(requireUserId(req)) }));
