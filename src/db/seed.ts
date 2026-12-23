import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql, eq, inArray, and, ne, isNull } from 'drizzle-orm';
import { Pool } from 'pg';
import { makeDemoSignaturePng } from './demo-png';
import { CONSENT_TEXT, CONSENT_VERSION } from '../lib/consent';
import * as schema from './schema';
import seedData from '../../fixtures/seed-data.json';
import roomsData from '../../fixtures/server-only/rooms.json';

export async function seed(targetDb: NodePgDatabase<typeof schema>) {
  console.log('🌱 Starting database seed...');

  // 1. Dealers
  const dealersValues = seedData.dealers.map((d) => ({
    id: d.id,
    name: d.name,
  }));

  await targetDb
    .insert(schema.dealers)
    .values(dealersValues)
    .onConflictDoUpdate({
      target: schema.dealers.id,
      set: { name: sql.raw('excluded.name') },
    });
  console.log(`✓ Seeded ${dealersValues.length} dealers`);

  // 2. Dealer Email Domains
  const domainValues: { dealerId: string; domain: string }[] = [];
  for (const d of seedData.dealers) {
    for (const dom of d.emailDomains) {
      domainValues.push({
        dealerId: d.id,
        domain: dom,
      });
    }
  }

  if (domainValues.length > 0) {
    await targetDb
      .insert(schema.dealerEmailDomains)
      .values(domainValues)
      .onConflictDoNothing({
        target: [schema.dealerEmailDomains.dealerId, schema.dealerEmailDomains.domain],
      });
  }
  console.log(`✓ Seeded ${domainValues.length} dealer email domains`);

  // 3. OpenChat Rooms (server-side only)
  const roomsValues = roomsData.map((r) => ({
    id: r.id,
    name: r.name,
    url: r.url,
  }));

  await targetDb
    .insert(schema.openchatRooms)
    .values(roomsValues)
    .onConflictDoUpdate({
      target: schema.openchatRooms.id,
      set: {
        name: sql.raw('excluded.name'),
        url: sql.raw('excluded.url'),
      },
    });
  console.log(`✓ Seeded ${roomsValues.length} OpenChat rooms`);

  // 4. Room to Dealer Region Mapping
  const roomRegionMap = new Map<string, { dealerId: string; regionName: string; roomId: string }>();
  for (const b of seedData.branches) {
    const key = `${b.dealerId}__${b.region}`;
    if (!roomRegionMap.has(key)) {
      roomRegionMap.set(key, {
        dealerId: b.dealerId,
        regionName: b.region,
        roomId: b.roomId,
      });
    }
  }

  const roomRegionValues = Array.from(roomRegionMap.values());
  await targetDb
    .insert(schema.roomToDealerRegion)
    .values(roomRegionValues)
    .onConflictDoUpdate({
      target: [schema.roomToDealerRegion.dealerId, schema.roomToDealerRegion.regionName],
      set: {
        roomId: sql.raw('excluded.room_id'),
      },
    });
  console.log(`✓ Seeded ${roomRegionValues.length} room-to-dealer-region mappings`);

  // 5. Branches (dmsCode unique, 34 branches)
  const branchValues = seedData.branches.map((b) => ({
    dmsCode: b.code,
    dealerId: b.dealerId,
    name: b.name,
    province: b.province,
    region: b.region,
    status: b.status as 'active' | 'inactive',
  }));

  await targetDb
    .insert(schema.branches)
    .values(branchValues)
    .onConflictDoUpdate({
      target: schema.branches.dmsCode,
      set: {
        name: sql.raw('excluded.name'),
        dealerId: sql.raw('excluded.dealer_id'),
        province: sql.raw('excluded.province'),
        region: sql.raw('excluded.region'),
        status: sql.raw('excluded.status'),
      },
    });
  console.log(`✓ Seeded ${branchValues.length} branches`);

  // 6. Consent text (single source of truth: src/lib/consent.ts); older versions are closed
  await targetDb
    .insert(schema.consentTexts)
    .values({
      version: CONSENT_VERSION,
      content: CONSENT_TEXT,
      activeFrom: new Date('2026-01-01T00:00:00.000Z'),
      activeTo: null,
    })
    .onConflictDoUpdate({
      target: schema.consentTexts.version,
      set: {
        content: sql.raw('excluded.content'),
        activeFrom: sql.raw('excluded.active_from'),
        activeTo: sql`NULL`,
      },
    });
  await targetDb
    .update(schema.consentTexts)
    .set({ activeTo: new Date() })
    .where(and(ne(schema.consentTexts.version, CONSENT_VERSION), isNull(schema.consentTexts.activeTo)));
  console.log(`✓ Seeded active consent text (${CONSENT_VERSION})`);

  // 6b. Admin User from env (if present)
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPasswordHash = process.env.ADMIN_PASSWORD_HASH;
  if (adminEmail && adminPasswordHash) {
    const normalizedEmail = adminEmail.trim().toLowerCase();
    await targetDb
      .insert(schema.adminUsers)
      .values({
        email: normalizedEmail,
        passwordHash: adminPasswordHash.trim(),
        role: 'admin',
      })
      .onConflictDoUpdate({
        target: schema.adminUsers.email,
        set: {
          passwordHash: adminPasswordHash.trim(),
          role: 'admin',
        },
      });
    console.log(`✓ Seeded admin user (${normalizedEmail})`);
  }

  // 7. Optional sample requests behind --demo or --with-samples flag
  const withSamples = process.argv.includes('--with-samples') || process.argv.includes('--demo');
  if (withSamples) {
    console.log('🌱 Adding sample requests (--demo / --with-samples flag enabled)...');
    // Spread demo requests over three fixture branches; each has a default room mapping, so Approve works
    const SITES: Record<string, { domain: string; roomId: string }> = {
      '1234': { domain: 'lotustelecom.example', roomId: 'r-lotus-central' },
      '5678': { domain: 'harbormobile.example', roomId: 'r-harbor-east' },
      '2468': { domain: 'orchiddevices.example', roomId: 'r-orchid-all' },
    };
    const SITE_OF: Record<string, string> = {
      'REQ-0057': '1234', 'REQ-0056': '5678', 'REQ-0055': '1234', 'REQ-0054': '5678', 'REQ-0053': '2468',
      'REQ-0052': '1234', 'REQ-0051': '2468', 'REQ-0050': '5678', 'REQ-0049': '1234', 'REQ-0048': '2468',
    };
    const branchRows = await targetDb
      .select({ id: schema.branches.id, dmsCode: schema.branches.dmsCode })
      .from(schema.branches)
      .where(inArray(schema.branches.dmsCode, Object.keys(SITES)));
    const branchIdOf = (code: string) => {
      const row = branchRows.find((r) => r.dmsCode === code);
      if (!row) throw new Error(`Demo seed needs fixture branch ${code}; run the base seed first`);
      return row.id;
    };
    const branchId = branchIdOf('1234');

    const demoBase = [
      {
        id: 'REQ-0057',
        branchId,
        firstName: 'Anchalee',
        lastName: 'Rattana',
        email: 'anchalee.r@lotustelecom.example',
        emailVerifiedAt: new Date('2026-06-18T09:40:00.000Z'),
        consentTextVersion: CONSENT_VERSION,
        consentAt: new Date('2026-06-18T09:42:00.000Z'),
        signatureKind: 'drawn' as const,
        signatureRef: 'demo-anchalee-drawn',
        status: 'pending_review' as const,
        domainMismatch: false,
        createdAt: new Date('2026-06-18T09:42:00.000Z'),
      },
      {
        id: 'REQ-0056',
        branchId,
        firstName: 'Preecha',
        lastName: 'Sombat',
        email: 'preecha.s@mailbox.example',
        emailVerifiedAt: new Date('2026-06-18T09:13:00.000Z'),
        consentTextVersion: CONSENT_VERSION,
        consentAt: new Date('2026-06-18T09:15:00.000Z'),
        signatureKind: 'typed' as const,
        signatureRef: 'Preecha Sombat',
        status: 'pending_review' as const,
        domainMismatch: true,
        createdAt: new Date('2026-06-18T09:15:00.000Z'),
      },
      {
        id: 'REQ-0055',
        branchId,
        firstName: 'Napat',
        lastName: 'Chaiyo',
        email: 'napat.c@lotustelecom.example',
        emailVerifiedAt: new Date('2026-06-17T16:18:00.000Z'),
        consentTextVersion: CONSENT_VERSION,
        consentAt: new Date('2026-06-17T16:20:00.000Z'),
        signatureKind: 'typed' as const,
        signatureRef: 'Napat Chaiyo',
        status: 'approved' as const,
        roomId: 'r-lotus-central',
        domainMismatch: false,
        createdAt: new Date('2026-06-17T16:20:00.000Z'),
      },
      {
        id: 'REQ-0054',
        branchId,
        firstName: 'Kanda',
        lastName: 'Boonmee',
        email: 'kanda.b@lotustelecom.example',
        emailVerifiedAt: new Date('2026-06-17T11:01:00.000Z'),
        consentTextVersion: CONSENT_VERSION,
        consentAt: new Date('2026-06-17T11:03:00.000Z'),
        signatureKind: 'drawn' as const,
        signatureRef: 'demo-kanda-drawn',
        status: 'invite_sent' as const,
        roomId: 'r-lotus-central',
        inviteSentAt: new Date('2026-06-17T11:15:00.000Z'),
        domainMismatch: false,
        createdAt: new Date('2026-06-17T11:03:00.000Z'),
      },
      {
        id: 'REQ-0053',
        branchId,
        firstName: 'Wirat',
        lastName: 'Suksan',
        email: 'wirat.s@lotustelecom.example',
        emailVerifiedAt: new Date('2026-06-17T09:45:00.000Z'),
        consentTextVersion: CONSENT_VERSION,
        consentAt: new Date('2026-06-17T09:48:00.000Z'),
        signatureKind: 'drawn' as const,
        signatureRef: 'demo-wirat-drawn',
        status: 'pending_review' as const,
        domainMismatch: false,
        createdAt: new Date('2026-06-17T09:48:00.000Z'),
      },
      {
        id: 'REQ-0052',
        branchId,
        firstName: 'Sasithorn',
        lastName: 'Dee',
        email: 'sasithorn.d@lotustelecom.example',
        emailVerifiedAt: new Date('2026-06-16T15:28:00.000Z'),
        consentTextVersion: CONSENT_VERSION,
        consentAt: new Date('2026-06-16T15:30:00.000Z'),
        signatureKind: 'typed' as const,
        signatureRef: 'Sasithorn Dee',
        status: 'rejected' as const,
        rejectionReason: 'Branch code does not match the dealer records.',
        domainMismatch: false,
        createdAt: new Date('2026-06-16T15:30:00.000Z'),
      },
      {
        id: 'REQ-0051',
        branchId,
        firstName: 'Thanakorn',
        lastName: 'Mee',
        email: 'thanakorn.m@lotustelecom.example',
        emailVerifiedAt: new Date('2026-06-16T10:10:00.000Z'),
        consentTextVersion: CONSENT_VERSION,
        consentAt: new Date('2026-06-16T10:12:00.000Z'),
        signatureKind: 'drawn' as const,
        signatureRef: 'demo-thanakorn-drawn',
        status: 'invite_sent' as const,
        roomId: 'r-lotus-central',
        inviteSentAt: new Date('2026-06-16T10:20:00.000Z'),
        domainMismatch: false,
        createdAt: new Date('2026-06-16T10:12:00.000Z'),
      },
      {
        id: 'REQ-0050',
        branchId,
        firstName: 'Pimchanok',
        lastName: 'Lao',
        email: 'pimchanok.l@lotustelecom.example',
        emailVerifiedAt: new Date('2026-06-15T17:52:00.000Z'),
        consentTextVersion: CONSENT_VERSION,
        consentAt: new Date('2026-06-15T17:55:00.000Z'),
        signatureKind: 'typed' as const,
        signatureRef: 'Pimchanok Lao',
        status: 'pending_review' as const,
        domainMismatch: false,
        createdAt: new Date('2026-06-15T17:55:00.000Z'),
      },
      {
        id: 'REQ-0049',
        branchId,
        firstName: 'Somsak',
        lastName: 'Yim',
        email: 'somsak.y@lotustelecom.example',
        emailVerifiedAt: new Date('2026-06-15T13:38:00.000Z'),
        consentTextVersion: CONSENT_VERSION,
        consentAt: new Date('2026-06-15T13:40:00.000Z'),
        signatureKind: 'drawn' as const,
        signatureRef: 'demo-somsak-drawn',
        status: 'invite_sent' as const,
        roomId: 'r-lotus-central',
        inviteSentAt: new Date('2026-06-15T13:50:00.000Z'),
        domainMismatch: false,
        createdAt: new Date('2026-06-15T13:40:00.000Z'),
      },
      {
        id: 'REQ-0048',
        branchId,
        firstName: 'Ratree',
        lastName: 'Phong',
        email: 'ratree.p@lotustelecom.example',
        emailVerifiedAt: new Date('2026-06-14T09:02:00.000Z'),
        consentTextVersion: CONSENT_VERSION,
        consentAt: new Date('2026-06-14T09:05:00.000Z'),
        signatureKind: 'typed' as const,
        signatureRef: 'Ratree Phong',
        status: 'rejected' as const,
        rejectionReason: 'Incomplete employee verification details.',
        domainMismatch: false,
        createdAt: new Date('2026-06-14T09:05:00.000Z'),
      },
    ];
    const demoRequests = demoBase.map((r) => {
      const site = SITES[SITE_OF[r.id]];
      return {
        ...r,
        branchId: branchIdOf(SITE_OF[r.id]),
        // keep the deliberate mismatch row (mailbox.example) as is
        email: r.email.replace('@lotustelecom.example', `@${site.domain}`),
        roomId: r.roomId ? site.roomId : undefined,
      };
    });

    // Resolve admin (if seeded from env) so demo reviews carry a real reviewer id
    const adminRows = process.env.ADMIN_EMAIL
      ? await targetDb
          .select({ id: schema.adminUsers.id })
          .from(schema.adminUsers)
          .where(eq(schema.adminUsers.email, process.env.ADMIN_EMAIL.trim().toLowerCase()))
          .limit(1)
      : [];
    const reviewerId = adminRows[0]?.id ?? null;
    const actor = String(reviewerId ?? 1);

    // Signatures go through the StorageProvider, same as real submissions
    // (dynamic import: 'server-only' needs the react-server condition, see package.json scripts)
    const { LocalDiskStorageProvider } = await import('../server/storage');
    const storage = new LocalDiskStorageProvider();

    for (const item of demoRequests) {
      const isTyped = item.signatureKind === 'typed';
      const typedText = item.signatureRef;
      const signatureRef = isTyped ? `demo-${item.id}.txt` : `demo-${item.id}.png`;
      if (isTyped) {
        await storage.put(signatureRef, Buffer.from(typedText, 'utf8'), 'text/plain');
      } else {
        await storage.put(signatureRef, makeDemoSignaturePng(`${item.firstName} ${item.lastName}`), 'image/png');
      }

      const reviewed = item.status !== 'pending_review';
      // Request + audit rows in one transaction; audit rows only for newly inserted requests
      // (audit_log has no unique key, so this keeps re-runs idempotent).
      await targetDb.transaction(async (tx) => {
        const inserted = await tx
          .insert(schema.requests)
          .values({ ...item, signatureRef, reviewerId: reviewed ? reviewerId : null })
          .onConflictDoNothing({ target: schema.requests.id })
          .returning({ id: schema.requests.id });
        if (inserted.length === 0) return;

        const audit = (
          action: string,
          who: string,
          before: object | null,
          after: object,
          createdAt: Date
        ) =>
          tx.insert(schema.auditLog).values({
            actor: who,
            action,
            entity: 'requests',
            entityId: item.id,
            before,
            after,
            createdAt,
          });

        await audit(
          'create_request',
          'public_requester',
          null,
          {
            requestId: item.id,
            branchId: item.branchId,
            status: 'pending_review',
            signatureKind: item.signatureKind,
            domainMismatch: item.domainMismatch,
          },
          item.createdAt
        );

        const at = (ms: number) => new Date(item.createdAt.getTime() + ms);
        if (item.status === 'approved' || item.status === 'invite_sent') {
          await audit(
            'approve_request',
            actor,
            { status: 'pending_review' },
            { status: 'approved', roomId: item.roomId },
            at(60000)
          );
        }
        if (item.status === 'invite_sent' && item.inviteSentAt) {
          await audit(
            'send_invite',
            actor,
            { status: 'approved' },
            { status: 'invite_sent', roomId: item.roomId },
            item.inviteSentAt
          );
        }
        if (item.status === 'rejected') {
          await audit(
            'reject_request',
            actor,
            { status: 'pending_review' },
            { status: 'rejected' },
            at(120000)
          );
        }
      });
    }

    // Explicit ids REQ-0048..0057 bypass the sequence; move it past them so new submissions never collide
    await targetDb.execute(
      sql`SELECT setval('requests_id_seq', GREATEST((SELECT last_value FROM requests_id_seq), 57))`
    );

    console.log(`✓ Seeded ${demoRequests.length} fictional sample demo requests`);
  } else {
    console.log('✓ Skipped requests (fictional requests only added with --demo / --with-samples)');
  }

  console.log('✅ Seed completed successfully.');
}

async function run() {
  const connectionString =
    process.env.DATABASE_URL || 'postgresql://user:password@localhost:5432/openchat';
  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });

  try {
    await seed(db);
  } catch (err) {
    console.error('❌ Seed failed:', err);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

// Auto-run if executed directly
if (typeof require !== 'undefined' && require.main === module) {
  run();
} else if (process.argv[1]?.includes('seed.ts')) {
  run();
}
