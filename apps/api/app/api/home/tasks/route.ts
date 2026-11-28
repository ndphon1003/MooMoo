import { privateRoute as route } from '@/lib/http';
import { requireUserId } from '@/features/users';
import { listHomeTasks } from '@/features/home';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** DS-02: "Việc cần làm" on 01 Trang chủ. */
export const GET = route(async (req: Request) => ({ tasks: await listHomeTasks(requireUserId(req)) }));
