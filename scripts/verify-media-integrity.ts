import { backfillAndHydrateAllMedia, verifyProjectMediaIntegrity } from '../server/media-store.ts';

async function main() {
  const sync = await backfillAndHydrateAllMedia();
  console.log('[verify-media-integrity] Sync:', JSON.stringify(sync));

  const report = await verifyProjectMediaIntegrity();
  console.log('[verify-media-integrity] Report:', JSON.stringify(report, null, 2));

  if (report.missing.length > 0) {
    console.error(`[verify-media-integrity] FAILED: ${report.missing.length} missing media reference(s).`);
    process.exit(1);
  }

  console.log('[verify-media-integrity] PASSED: all referenced media files exist and are persisted.');
  process.exit(0);
}

void main();
