#!/usr/bin/env node

// Copy only products from Saba to Azal in the shared Firestore products collection.
// Preview by default; --apply creates missing destination products.
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const PROJECT_ID = 'saba-613a2';
const SOURCE = 'saba-613a3';
const TARGET = 'azal-685u7';
const APPLY = process.argv.includes('--apply');
const app = initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID });
const db = getFirestore(app);

const identity = data => JSON.stringify([
  String(data.city ?? '').trim(), String(data.typeId ?? '').trim(),
  String(data.name ?? '').trim().toLocaleLowerCase(),
]);

try {
  const [sourceActivity, targetActivity] = await Promise.all([
    db.collection('activities').doc(SOURCE).get(),
    db.collection('activities').doc(TARGET).get(),
  ]);
  if (!sourceActivity.exists || !targetActivity.exists) {
    throw new Error(`Missing activity: ${!sourceActivity.exists ? SOURCE : TARGET}`);
  }

  const products = db.collection('products');
  const [source, target] = await Promise.all([
    products.where('activityId', '==', SOURCE).get(),
    products.where('activityId', '==', TARGET).get(),
  ]);
  const targetByIdentity = new Map();
  for (const item of target.docs) {
    const key = identity(item.data());
    if (!targetByIdentity.has(key)) targetByIdentity.set(key, []);
    targetByIdentity.get(key).push(item.id);
  }
  const sourceToTarget = new Map();
  const pending = [];

  for (const item of source.docs) {
    const match = targetByIdentity.get(identity(item.data()))?.shift();
    const targetId = match || `copy_${TARGET}_${item.id}`;
    sourceToTarget.set(item.id, targetId);
    if (!match) {
      pending.push({ item, targetId });
    }
  }

  console.log(`Firebase project: ${PROJECT_ID}`);
  console.log(`Source ${SOURCE}: ${source.size} products; destination ${TARGET}: ${target.size} products.`);
  console.log(`New products: ${pending.length}; already matched by city/type/name: ${source.size - pending.length}.`);
  if (!APPLY) {
    console.log('Preview only. Add --apply to copy the new products.');
  } else {
    let copied = 0;
    for (let offset = 0; offset < pending.length; offset += 25) {
      const batch = db.batch();
      for (const { item, targetId } of pending.slice(offset, offset + 25)) {
        const data = item.data();
        const parentProduct = typeof data.parentProduct === 'string'
          ? sourceToTarget.get(data.parentProduct) ?? data.parentProduct : data.parentProduct;
        const deductions = Array.isArray(data.deductions)
          ? data.deductions.map(deduction => ({
            ...deduction,
            productId: sourceToTarget.get(deduction.productId) ?? deduction.productId,
          })) : data.deductions;
        batch.create(products.doc(targetId), {
          ...data,
          activityId: TARGET,
          ...(Object.hasOwn(data, 'parentProduct') ? { parentProduct } : {}),
          ...(Object.hasOwn(data, 'deductions') ? { deductions } : {}),
        });
      }
      await batch.commit();
      copied += Math.min(25, pending.length - offset);
      console.log(`Copied ${copied}/${pending.length}`);
    }
    console.log(`Finished. Copied ${copied} products to ${TARGET}.`);
  }
} catch (error) {
  console.error('Copy failed:', error);
  process.exitCode = 1;
} finally {
  await app.delete();
}
