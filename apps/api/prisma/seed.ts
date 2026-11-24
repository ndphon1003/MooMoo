// Demo data for local development and for the judges' trial accounts.
// Safe to run more than once: it upserts by fixed ids.
import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();

const members = [
  { id: 'demo-vu', displayName: 'Vũ', phone: '0900000001' },
  { id: 'demo-thao', displayName: 'Thảo', phone: '0900000002' },
  { id: 'demo-phon', displayName: 'Phôn', phone: '0900000003' },
];

async function main() {
  for (const m of members) {
    await db.member.upsert({ where: { id: m.id }, update: {}, create: { ...m, isDemo: true } });
  }
  await db.group.upsert({
    where: { id: 'demo-group' },
    update: {},
    create: {
      id: 'demo-group',
      name: 'Team MooMoo',
      aiConsent: true,
      members: {
        create: members.map((m, i) => ({ memberId: m.id, role: i === 0 ? 'OWNER' : 'MEMBER' })),
      },
    },
  });
  console.log(`Seeded ${members.length} demo members and 1 group.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
