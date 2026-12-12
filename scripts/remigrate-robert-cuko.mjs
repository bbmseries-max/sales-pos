import { initializeApp, cert, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_COLLECTION = 'products';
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
  console.log(`🔑 Using key: ${keyPath}`);
  initializeApp({ credential: cert(JSON.parse(fs.readFileSync(keyPath, 'utf8'))) });
} else {
  initializeApp({ credential: applicationDefault() });
}

const db = getFirestore();

const DEPARTMENT_RULES = [
  {
    id: 'cat-dairy',
    name: 'Γαλακτοκομικά & Ψυγείου',
    defaultVat: 13,
    keywords: [
      'γαλα', 'γιαουρτι', 'τυρι', 'φετα', 'κασερι', 'γραβιερα', 'κεφαλοτυρι', 'μυζηθρα', 'ανθοτυρο',
      'βουτυρο', 'μαργαρινη', 'κρεμα γαλακτος', 'αυγα', 'αλλαντικα', 'ζαμπον', 'γαλοπουλα', 'σαλαμι', 'μπειικον', 'λουκανικο',
      'milk', 'yogurt', 'yoghurt', 'cheese', 'feta', 'gouda', 'edam', 'cheddar', 'mozzarella', 'butter', 'margarine', 'cream', 'eggs', 'ham', 'salami', 'bacon', 'sausage',
      'qumesht', 'kos', 'djath', 'kackavall', 'gjize', 'gjalpe', 'veze', 'sallam', 'proshute', 'suxhuk'
    ]
  },
  {
    id: 'cat-alcohol',
    name: 'Κάβα & Μπύρες',
    defaultVat: 24,
    keywords: [
      'μπυρα', 'κρασι', 'οινος', 'ουισκι', 'βοτκα', 'τζιν', 'ρουμι', 'τεκιλα', 'ουζο', 'τσιπουρο', 'ρακη', 'λικερ', 'σαμπανια', 'ρετσινα',
      'beer', 'lager', 'pilsner', 'wine', 'whisky', 'whiskey', 'vodka', 'gin', 'rum', 'tequila', 'ouzo', 'tsipouro', 'raki', 'liqueur', 'champagne', 'brandy', 'cognac',
      'birre', 'vere', 'konjak', 'uiski'
    ]
  },
  {
    id: 'cat-drinks',
    name: 'Αναψυκτικά & Ποτά',
    defaultVat: 13,
    keywords: [
      'νερο', 'αναψυκτικο', 'χυμος', 'πορτοκαλαδα', 'λεμοναδα', 'βυσσιναδα', 'κοκα κολα', 'σοδα', 'τονικ', 'ενεργειακο', 'ισοτονικο',
      'καφες', 'εσπρεσο', 'φραπε', 'ελληνικος', 'τσαι', 'χαμομηλι', 'κακαο',
      'water', 'juice', 'frulite', 'amita', 'motion', 'coca cola', 'cola', 'pepsi', 'fanta', 'sprite', '7up', 'soda', 'tonic', 'ice tea', 'lipton', 'red bull', 'monster', 'hell', 'energy drink', 'coffee', 'espresso', 'nescafe', 'jacobs', 'tea', 'cocoa',
      'uje', 'leng', 'pije', 'kafe', 'caj', 'kakao', 'gazuar'
    ]
  },
  {
    id: 'cat-bakery-snacks',
    name: 'Αρτοποιείο & Σνακ',
    defaultVat: 13,
    keywords: [
      'ψωμι', 'φρυγανια', 'φρυγανιες', 'παξιμαδι', 'παξιμαδια', 'κριτσινια', 'κρουασαν', 'τσουρεκι', 'κεικ', 'μπισκοτα',
      'πατατακια', 'γαριδακια', 'σοκολατα', 'γκοφρετα', 'καραμελες', 'τσιχλες', 'ξηροι καρποι', 'πασατεμπος',
      'bread', 'toast', 'rusk', 'crackers', 'elite', 'croissant', 'cake', 'biscuit', 'biscuits', 'cookies', 'oreo', 'chips', 'lays', 'ruffles', 'doritos', 'pringles', 'snacks', 'chocolate', 'ion', 'lacta', 'kinder', 'wafer', 'candy', 'gum', 'nuts', 'peanuts', 'almonds',
      'buke', 'biskota', 'cokollate', 'patatina', 'kikirika', 'bajame', 'arra', 'karamele', 'camcakez'
    ]
  },
  {
    id: 'cat-produce',
    name: 'Φρούτα & Λαχανικά',
    defaultVat: 13,
    keywords: [
      'ντοματα', 'ντοματες', 'αγγουρι', 'πατατες', 'κρεμμυδι', 'κρεμμυδια', 'σκορδο', 'πιπερια', 'πιπεριες', 'καροτο', 'καροτα', 'μαρουλι', 'λαχανο', 'σπανακι', 'κολοκυθι', 'μελιτζανα',
      'μηλο', 'μηλα', 'μπανανα', 'μπανανες', 'πορτοκαλι', 'πορτοκαλια', 'λεμονι', 'λεμονια', 'καρπουζι', 'πεπονι', 'σταφυλι', 'φραουλα', 'αχλαδι', 'ροδακινο',
      'tomato', 'tomatoes', 'cucumber', 'potato', 'potatoes', 'onion', 'garlic', 'pepper', 'carrot', 'lettuce', 'cabbage', 'spinach', 'zucchini', 'eggplant',
      'apple', 'banana', 'orange', 'lemon', 'watermelon', 'melon', 'grape', 'strawberry', 'pear', 'peach',
      'domate', 'kastravec', 'patate', 'qepe', 'hudher', 'speca', 'karota', 'sallate', 'laker', 'spinaq', 'kungull', 'patellxhan', 'molle', 'banane', 'portokall', 'limon', 'shalqi', 'pjeper', 'rrush', 'luleshtrydhe', 'dardhe', 'pjeshke'
    ]
  },
  {
    id: 'cat-pantry',
    name: 'Τρόφιμα Παντοπωλείου',
    defaultVat: 13,
    keywords: [
      'μακαρονια', 'σπαγγετι', 'κριθαρακι', 'ζυμαρικα', 'ρυζι', 'αλευρι', 'ζαχαρη', 'αλατι', 'ελαιολαδο', 'ηλιελαιο', 'λαδι', 'ξυδι', 'ντοματοπολτος', 'πελτες',
      'φακες', 'φασολια', 'ρεβυθια', 'μελι', 'μαρμελαδα', 'πραλινα', 'μερεντα', 'τονος', 'κονσερβα', 'μπαχαρικα', 'ριγανη',
      'pasta', 'spaghetti', 'macaroni', 'barilla', 'misko', 'rice', 'flour', 'sugar', 'salt', 'olive oil', 'sunflower oil', 'oil', 'vinegar', 'tomato paste', 'passata', 'lentils', 'beans', 'chickpeas', 'honey', 'jam', 'nutella', 'tuna', 'canned', 'spices', 'oregano', 'ketchup', 'mayo',
      'makarona', 'oriz', 'miell', 'sheqer', 'kripe', 'vaj', 'uthull', 'salce', 'thjerreza', 'fasule', 'qiqra', 'mjalte', 'recel', 'peshk ton'
    ]
  },
  {
    id: 'cat-frozen',
    name: 'Κατεψυγμένα',
    defaultVat: 13,
    keywords: [
      'κατεψυγμενο', 'κατεψυγμενα', 'παγωτο', 'φυλλο', 'σφολιατα', 'πιτσα', 'κοτομπουκιες', 'μπιφτεκι', 'αρακας', 'φασολακια', 'μπαμιες',
      'frozen', 'ice cream', 'pizza', 'puff pastry', 'nuggets', 'burger', 'peas', 'green beans',
      'ngrire', 'akullore', 'pica', 'bizele', 'mashurka'
    ]
  },
  {
    id: 'cat-cleaning',
    name: 'Καθαριστικά & Χαρτικά',
    defaultVat: 24,
    keywords: [
      'απορρυπαντικο', 'μαλακτικο', 'χλωρινη', 'καθαριστικο', 'πιατων', 'χαρτι υγειας', 'χαρτι κουζινας', 'χαρτοπετσετες', 'μωρομαντηλα', 'σακουλες απορριμματων', 'σφουγγαρι', 'αλουμινοχαρτο', 'μεμβρανη',
      'detergent', 'softener', 'bleach', 'cleaner', 'fairy', 'ariel', 'skip', 'lenor', 'ajax', 'dettol', 'toilet paper', 'kitchen roll', 'napkins', 'tissues', 'baby wipes', 'trash bags', 'sponge', 'foil',
      'detergjent', 'zbutes', 'zbardhues', 'klor', 'pastrues', 'leter higjienike', 'leter kuzhine', 'peceta', 'qese plehrash', 'sfungjer'
    ]
  },
  {
    id: 'cat-personal-care',
    name: 'Προσωπική Περιποίηση',
    defaultVat: 24,
    keywords: [
      'σαμπουαν', 'αφρολουτρο', 'σαπουνι', 'οδοντοκρεμα', 'οδοντοβουρτσα', 'αποσμητικο', 'ξυραφακια', 'σερβιετες', 'πανες', 'κρεμα',
      'shampoo', 'shower gel', 'soap', 'dove', 'nivea', 'pantene', 'head shoulders', 'toothpaste', 'colgate', 'toothbrush', 'deodorant', 'rexona', 'razor', 'gillette', 'pads', 'diapers', 'pampers',
      'shampo', 'xhel dushi', 'sapun', 'paste dhembesh', 'furce dhembesh', 'deodorant', 'brisk rroje', 'peceta higjienike', 'pelena'
    ]
  },
  {
    id: 'cat-tobacco-kiosk',
    name: 'Καπνικά & Ψιλικά',
    defaultVat: 24,
    keywords: [
      'τσιγαρα', 'καπνος', 'χαρτακια', 'φιλτρακια', 'αναπτηρας', 'μπαταριες', 'καρτα',
      'cigarettes', 'tobacco', 'rolling papers', 'filters', 'lighter', 'bic', 'batteries', 'duracell', 'iqos', 'heets', 'terea',
      'cigare', 'duhan', 'letra cigaresh', 'filtra', 'cakmak', 'bateri'
    ]
  }
];

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9α-ω\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyProduct(name, rawVat) {
  const normName = normalizeText(name);
  for (const dept of DEPARTMENT_RULES) {
    for (const kw of dept.keywords) {
      const normKw = normalizeText(kw);
      const regex = new RegExp(`(^|\\s)${normKw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$|s|ες|α|ια|ου)`, 'i');
      if (regex.test(normName)) {
        return {
          categoryId: dept.id,
          categoryName: dept.name,
          vatRate: [0, 6, 13, 24].includes(rawVat) ? rawVat : dept.defaultVat
        };
      }
    }
  }
  return {
    categoryId: 'cat-general',
    categoryName: 'Γενικά Τρόφιμα',
    vatRate: [0, 6, 13, 24].includes(rawVat) ? rawVat : 13
  };
}

function parseVat(rawTax) {
  if (rawTax === undefined || rawTax === null || String(rawTax).trim() === '') return null;
  const num = parseFloat(String(rawTax).replace('%', '').replace(',', '.'));
  if (isNaN(num)) return null;
  if (num > 0 && num < 1) return Math.round(num * 100);
  if (num > 1 && num < 2) return Math.round((num - 1) * 100);
  return Math.round(num);
}

function parseValidExpiry(rawExp) {
  const s = String(rawExp || '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

async function run() {
  console.log(`\n📥 Reading source /${SOURCE_COLLECTION} (read-only)...`);
  const sourceSnap = await db.collection(SOURCE_COLLECTION).get();
  console.log(`📦 Source documents read: ${sourceSnap.size}`);

  const cleanProducts = [];
  const deptCounts = {};
  let withExpiryCount = 0;

  sourceSnap.forEach((docSnap) => {
    const raw = docSnap.data();

    if (raw.tenantId && raw.tenantId !== 'SHOP-01' && raw.tenantId !== TARGET_SHOP_SLUG) {
      return;
    }

    const barcode = String(raw.barcode || raw.ean || raw.sku || raw.id || docSnap.id)
      .replace(/\s+/g, '')
      .replace(/\//g, '-')
      .trim();
    const name = String(raw.name || raw.title || '').trim();
    if (!barcode || !name) return;

    const parsedVat = parseVat(raw.vatRate ?? raw.taxRate ?? raw.vat);
    const classified = classifyProduct(name, parsedVat);
    deptCounts[classified.categoryName] = (deptCounts[classified.categoryName] || 0) + 1;

    const price = Number((parseFloat(String(raw.price ?? 0)) || 0).toFixed(2));
    const rawCost = raw.costPrice ?? raw.purchasePrice ?? raw.wholesalePrice;
    const costPrice =
      rawCost !== undefined && rawCost !== null && String(rawCost).trim() !== ''
        ? Number((parseFloat(String(rawCost)) || 0).toFixed(2))
        : Number((price * 0.7).toFixed(2));

    const stockQuantity = parseFloat(String(raw.stockQuantity ?? raw.stock ?? 0)) || 0;
    const isWeighted = Boolean(raw.isWeighted) || /^2[89]\d{11}$/.test(barcode);

    const validExpire = parseValidExpiry(raw.expire || raw.expireDate || raw.expiryDate);
    if (validExpire) withExpiryCount++;

    const statusStr = String(raw.status || '').trim().toLowerCase();
    const isActive =
      raw.isActive === false && statusStr === 'active' ? true : raw.isActive !== false;

    const nowIso = new Date().toISOString();
    const docObj = {
      id: String(raw.id || docSnap.id).trim(),
      barcode,
      sku: String(raw.sku || barcode).trim(),
      name,
      price,
      costPrice,
      purchasePrice: costPrice,
      vatRate: classified.vatRate,
      stockQuantity,
      stock: stockQuantity,
      categoryId: classified.categoryId,
      categoryName: classified.categoryName,
      isWeighted,
      isActive,
      isPinned: Boolean(raw.isPinned),
      tenantId: TARGET_SHOP_SLUG,
      storeId: TARGET_SHOP_SLUG,
      createdAt: raw.createdAt || nowIso,
      updatedAt: nowIso
    };

    if (validExpire) docObj.expire = validExpire;
    if (raw.brand) docObj.brand = String(raw.brand).trim();
    if (raw.imageUrl || raw.image) {
      docObj.imageUrl = String(raw.imageUrl || raw.image).trim();
      docObj.image = docObj.imageUrl;
    }
    if (raw.shelfLocation) docObj.shelfLocation = String(raw.shelfLocation).trim();
    if (raw.notes) docObj.notes = String(raw.notes).trim();

    cleanProducts.push({ docId: barcode, data: docObj });
  });

  console.log(`\n✅ Prepared ${cleanProducts.length} clean products for /tenants/${TARGET_SHOP_SLUG}/products`);
  console.log(`📅 Products with genuine expiry date: ${withExpiryCount} (all others have NO expire field)`);
  console.log('\n📊 Department Breakdown:');
  Object.entries(deptCounts)
    .sort((a, b) => b[1] - a[1])
    .forEach(([dept, count]) => console.log(`   - ${dept.padEnd(28)} : ${count}`));

  if (!IS_COMMIT) {
    console.log('\n🔍 Dry-Run complete. Run with --commit to wipe & replace /tenants/robert-cuko/products:\n   node scripts/remigrate-robert-cuko.mjs --commit\n');
    return;
  }

  const targetCol = db.collection('tenants').doc(TARGET_SHOP_SLUG).collection('products');
  const existingSnap = await targetCol.get();
  console.log(`\n🗑️  Deleting ${existingSnap.size} old documents in /tenants/${TARGET_SHOP_SLUG}/products...`);
  const CHUNK = 450;
  for (let i = 0; i < existingSnap.docs.length; i += CHUNK) {
    const batch = db.batch();
    existingSnap.docs.slice(i, i + CHUNK).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }

  console.log(`🚀 Writing ${cleanProducts.length} clean documents...`);
  for (let i = 0; i < cleanProducts.length; i += CHUNK) {
    const batch = db.batch();
    cleanProducts.slice(i, i + CHUNK).forEach((item) => {
      batch.set(targetCol.doc(item.docId), item.data);
    });
    await batch.commit();
    console.log(`   ✔ Written ${Math.min(i + CHUNK, cleanProducts.length)} / ${cleanProducts.length}`);
  }

  console.log('\n🎉 Clean re-migration complete! Clear IndexedDB once in browser and reload.\n');
}

run().catch((err) => {
  console.error('❌ Re-migration failed:', err);
  process.exit(1);
});
