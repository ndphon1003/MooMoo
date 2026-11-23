// Quick check that the server runtime and its settings are in place after a deploy.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({
    ok: true,
    region: process.env.APP_REGION ?? null,
    bucket: Boolean(process.env.S3_BUCKET),
    database: Boolean(process.env.DATABASE_URL),
  });
}
