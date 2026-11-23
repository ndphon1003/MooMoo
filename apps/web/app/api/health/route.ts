// Quick check that the server runtime and its settings are in place, locally or after a deploy.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({
    ok: true,
    region: process.env.APP_REGION ?? null,
    database: Boolean(process.env.DATABASE_URL),
    storage: process.env.STORAGE_DRIVER ?? 's3',
    ai: process.env.AI_PROVIDER ?? 'bedrock',
  });
}
