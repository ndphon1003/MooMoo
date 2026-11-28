import { updateAiConsent } from '@/features/groups';
import { readBody, requireUserId } from '@/features/users';
import { privateRoute as route } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Context = { params: Promise<{ groupId: string }> };

export const PATCH = route(async (req: Request, { params }: Context) =>
  updateAiConsent(requireUserId(req), (await params).groupId, await readBody(req)),
);
