import { route } from '@/lib/http';
import { listDemoAccounts } from '@/features/users';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = route(async () => listDemoAccounts());
