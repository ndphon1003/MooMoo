import { PrismaClient } from '@prisma/client';

// One client per server process. In dev, Next.js reloads modules, so keep it on globalThis.
// DATABASE_URL points at Supabase's transaction pooler in production (see .env.example).
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db = globalForPrisma.prisma ?? new PrismaClient({ omit: { user: { passwordHash: true } } });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db;
