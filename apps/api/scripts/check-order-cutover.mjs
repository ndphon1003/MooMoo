// A destructive legacy schema cutover requires explicit operator coordination.
import pg from 'pg';

const client = new pg.Client({ connectionString: process.env.DIRECT_URL, connectionTimeoutMillis: 5000 });
try {
  if (!process.env.DIRECT_URL) throw new Error('Missing DIRECT_URL');
  await client.connect();
  // Prisma's schema URL parameter is not a PostgreSQL search_path setting in node-postgres.
  const schema = new URL(process.env.DIRECT_URL).searchParams.get('schema') ?? 'public';
  const { rows } = await client.query(
    "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'orders' AND column_name = 'menu_id') AS legacy",
    [schema],
  );
  if (rows[0]?.legacy && process.env.ORDER_SCHEMA_CUTOVER_APPROVED !== 'true') {
    console.error(
      'Migration 011 requires a coordinated cutover. Stop old API instances, back up the database, then explicitly set ORDER_SCHEMA_CUTOVER_APPROVED=true.',
    );
    process.exitCode = 1;
  }
} catch {
  console.error('Order schema cutover check failed. Verify the direct database connection.');
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
