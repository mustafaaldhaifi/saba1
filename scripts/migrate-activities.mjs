#!/usr/bin/env node

/**
 * Sets activityId to `saba-613a3` on documents in each top-level Firestore
 * collection. Each collection is counted first; with --apply, the script asks
 * before reading and updating that collection. Without --apply it only counts.
 */

import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const APPLY = process.argv.includes('--apply');
const ACTIVITY_ID = 'saba-613a3';
const PAGE_SIZE = 450;
const WRITE_BATCH_SIZE = 25;
const projectId = process.env.GOOGLE_CLOUD_PROJECT
  || process.env.GCLOUD_PROJECT
  || process.env.FIREBASE_PROJECT_ID;

if (!projectId) {
  console.error('Set GOOGLE_CLOUD_PROJECT to your Firebase project ID first.');
  process.exit(1);
}

let initializeApp;
let applicationDefault;
let getFirestore;
let FieldPath;

try {
  ({ initializeApp, applicationDefault } = await import('firebase-admin/app'));
  ({ getFirestore, FieldPath } = await import('firebase-admin/firestore'));
} catch {
  console.error('Missing dependency. Install it with: npm install firebase-admin');
  process.exit(1);
}

const app = initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore(app);
const rl = createInterface({ input, output });

async function updateCollection(collection, total) {
  let cursor;
  let scanned = 0;
  let updated = 0;
  let completed = 0;
  let stage = 'starting';
  let lineWidth = 0;
  const startedAt = Date.now();
  let lastCompletedAt = startedAt;

  const showProgress = () => {
    const percent = Math.min(100, Math.floor((completed / total) * 100));
    const filled = Math.round(percent / 5);
    const bar = `${'#'.repeat(filled)}${'-'.repeat(20 - filled)}`;
    const elapsed = Math.floor((Date.now() - startedAt) / 1000);
    const idle = Math.floor((Date.now() - lastCompletedAt) / 1000);
    const line = `Progress ${collection.id}: [${bar}] ${percent}% (${completed}/${total} done, ${updated} updated, ${scanned} read) - ${stage} (${elapsed}s, ${idle}s since last update)`;
    if (output.isTTY) {
      output.write(`\r${line.padEnd(lineWidth)}`);
      lineWidth = line.length;
    }
    else console.log(line);
  };

  showProgress();
  const heartbeat = setInterval(showProgress, 5000);

  try {
    while (true) {
      let query = collection.orderBy(FieldPath.documentId()).limit(PAGE_SIZE);
      if (cursor) query = query.startAfter(cursor);

      stage = 'reading next batch';
      showProgress();
      const snapshot = await query.get();
      if (snapshot.empty) break;

      scanned += snapshot.size;
      const pending = snapshot.docs.filter(doc => doc.get('activityId') !== ACTIVITY_ID);
      completed += snapshot.size - pending.length;
      if (pending.length > 0) {
        for (let offset = 0; offset < pending.length; offset += WRITE_BATCH_SIZE) {
          const docs = pending.slice(offset, offset + WRITE_BATCH_SIZE);
          const batch = db.batch();
          docs.forEach(doc => batch.update(doc.ref, { activityId: ACTIVITY_ID }));
          stage = `saving batch of ${docs.length} documents`;
          showProgress();
          await batch.commit();
          updated += docs.length;
          completed += docs.length;
          lastCompletedAt = Date.now();
          showProgress();
        }
      }

      cursor = snapshot.docs[snapshot.docs.length - 1];
      stage = 'batch finished';
      showProgress();
    }
  } finally {
    clearInterval(heartbeat);
    if (output.isTTY) output.write('\n');
  }

  return { scanned, updated };
}

try {
  console.log(`Firebase project: ${projectId}`);
  console.log(`Field to set: activityId = "${ACTIVITY_ID}"`);

  if (!APPLY) {
    console.log('Preview mode: only collection names and counts will be requested.');
    console.log('Use -- --apply to review and approve collections one by one.');
  } else {
    console.log('Apply mode: each collection requires your approval before its documents are read.');
  }

  // Discover root collections (Firestore charges one read per listCollections request).
  const collections = (await db.listCollections())
    .sort((a, b) => a.id.localeCompare(b.id));

  if (collections.length === 0) {
    console.log('No top-level collections found.');
  }

  for (const collection of collections) {
    // Aggregation count returns no document bodies and has a lower read cost
    // than fetching every document, but it is not free.
    const countSnapshot = await collection.count().get();
    const count = countSnapshot.data().count;
    console.log(`\nCollection: ${collection.id} — ${count} document(s)`);

    if (!APPLY || count === 0) continue;

    const answer = (await rl.question(
      `Set activityId = "${ACTIVITY_ID}" for all ${count} document(s) in "${collection.id}"? [y/N/q] `,
    )).trim().toLowerCase();

    if (answer === 'q') {
      console.log('Stopped by user.');
      break;
    }
    if (!['y', 'yes', 'نعم', 'موافق'].includes(answer)) {
      console.log(`Skipped ${collection.id}.`);
      continue;
    }

    const result = await updateCollection(collection, count);
    console.log(`Finished ${collection.id}: read ${result.scanned}, updated ${result.updated}.`);
  }
} finally {
  rl.close();
  await app.delete();
}
