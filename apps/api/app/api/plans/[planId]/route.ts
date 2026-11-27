import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { getPlan } from '@/features/groups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ planId: string }> };

export const GET = route(async (req: Request, { params }: Context) =>
  getPlan(requireUserId(req), (await params).planId),
);
