/**
 * Copies ONLY genuine `expire` / `expireDate` fields from top-level `/products`
 * into `/tenants/robert-cuko/products` (ignores `statusDate`, leaves non-perishables blank).
 *
 * Usage:
 *   node scripts/sync-valid-expiry.mjs           # Dry-Run preview
 *   node scripts/sync-valid-expiry.mjs --commit  # Commit only matching docs
 */
import { initializeApp, cert, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TARGET_SHOP_SLUG = 'robert-cuko';
const IS_COMMIT = process.argv.includes('--commit');

const candidateDirs = [__dirname, path.resolve(__dirname, '../script'), process.cwd()];
let keyPath = null;
for (const dir of candidateDirs) {
  if (!fs.existsSync(dir)) continue;
  const found = fs.readdirSync(dir).find((f) => f.endsWith('.json') && f.includes('firebase-adminsdk'));
  if (found) {
    keyPath = path.join(dir, found);
    break;
  }
}

if (keyPath) {
  initializeApp({ credential: cert(JSON.parse(fs.readFileSync(keyPath, 'utf8'))) });
} else {
  initializeApp({ credential: applicationDefault() });
}

const db = getFirestore();

function parseValidExpiry(rawExp) {
  const s = String(rawExp || '').trim();
  if (!s) return null;

  let iso = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    iso = s;
  } else {
    const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  if (!iso) return null;

  // Reject all past legacy dates (2024, 2025, or earlier in 2026)
  const todayIso = new Date().toISOString().slice(0, 10);
  return iso >= todayIso ? iso : null;
}

async function run() {
  const sourceSnap = await db.collection('products').get();
  const updates = [];

  sourceSnap.forEach((docSnap) => {
    const raw = docSnap.data();
    const stDate = String(raw.statusDate || '').trim();
    const rawExp = String(raw.expire || raw.expireDate || raw.expiryDate || '').trim();

    // Skip if missing or identical to legacy statusDate
    if (!rawExp || rawExp === stDate) return;

    const validExpire = parseValidExpiry(rawExp);
    if (!validExpire) return;

    const barcode = String(raw.barcode || raw.ean || raw.sku || raw.id || docSnap.id)
      .replace(/\s+/g, '')
      .replace(/\//g, '-')
      .trim();
    if (!barcode) return;

    updates.push({ barcode, name: raw.name, expire: validExpire });
  });

  console.log(`📅 Found ${updates.length} products with genuine expiry dates in /products.`);
  updates.slice(0, 15).forEach((u) => console.log(`   • ${u.barcode} | ${u.name} -> ${u.expire}`));

  if (!IS_COMMIT) {
    console.log('\n🔍 Dry-Run complete. Run with --commit to apply:\n   node scripts/sync-valid-expiry.mjs --commit\n');
    return;
  }

  const targetCol = db.collection('tenants').doc(TARGET_SHOP_SLUG).collection('products');
  const nowIso = new Date().toISOString();
  const CHUNK = 450;

  for (let i = 0; i < updates.length; i += CHUNK) {
    const batch = db.batch();
    for (const item of updates.slice(i, i + CHUNK)) {
      batch.set(
        targetCol.doc(item.barcode),
        { expire: item.expire, updatedAt: nowIso },
        { merge: true }
      );
    }
    await batch.commit();
    console.log(`   ✔ Updated ${Math.min(i + CHUNK, updates.length)} / ${updates.length}`);
  }

  console.log('\n🎉 Done! Run Sync in the POS to pull only those updated items.\n');
}

run().catch((err) => {
  console.error('❌ Failed:', err);
  process.exit(1);
});