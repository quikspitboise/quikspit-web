#!/usr/bin/env node
/**
 * Seed Production Database
 *
 * Exports gallery_items from local PostgreSQL and imports them into
 * the production Neon database. Safe to run multiple times (uses
 * ON CONFLICT DO UPDATE). Items that production already has keep their
 * visibility and alt text.
 *
 * Usage:
 *   cd backend
 *   pnpm exec node -r ts-node/register scripts/seed-production.ts
 *
 * Required env vars (reads from backend/.env for local, prompt for production):
 *   SOURCE_ - local DB connection (defaults to your .env values)
 *   TARGET_ - production Neon DB connection (set these or pass them inline)
 *
 * The production certificate is always verified. For a private CA, point
 * NODE_EXTRA_CA_CERTS at its certificate file.
 *
 * Example:
 *   TARGET_HOST=ep-xxx.neon.tech \
 *   TARGET_PORT=5432 \
 *   TARGET_USERNAME=neondb_owner \
 *   TARGET_PASSWORD=xxx \
 *   TARGET_DATABASE=neondb \
 *   pnpm exec node -r ts-node/register scripts/seed-production.ts
 */

import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { GalleryItemEntity } from '../src/gallery/entities/gallery-item.entity';
import { getTargetOptions, upsertGalleryItem } from './gallery-seed';

config();

const sourceDB = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  username: process.env.DB_USERNAME || 'postgres',
  password: process.env.DB_PASSWORD || 'password',
  database: process.env.DB_NAME || 'quickspit_shine',
  entities: [GalleryItemEntity],
});

async function main() {
  const targetOptions = getTargetOptions(process.env);

  if (!targetOptions) {
    console.error(
      'Missing TARGET_ env vars. Set TARGET_HOST, TARGET_USERNAME, TARGET_PASSWORD, TARGET_DATABASE.',
    );
    process.exit(1);
  }

  console.log('Connecting to local database...');
  await sourceDB.initialize();
  const sourceRepo = sourceDB.getRepository(GalleryItemEntity);
  const items = await sourceRepo.find({ order: { displayOrder: 'ASC' } });
  console.log(`Found ${items.length} gallery items locally.`);

  if (items.length === 0) {
    console.log('Nothing to migrate.');
    await sourceDB.destroy();
    return;
  }

  console.log('Connecting to production database...');
  const targetDB = new DataSource(targetOptions);
  await targetDB.initialize();

  console.log('Upserting gallery items...');
  for (const item of items) {
    await upsertGalleryItem(targetDB, item);
    console.log(`  Upserted: ${item.title} (${item.id})`);
  }

  await targetDB.destroy();
  await sourceDB.destroy();
  console.log(`Done. Migrated ${items.length} gallery items.`);
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
