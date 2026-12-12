/**
 * Standalone Firestore Maintenance Script for /tenants/robert-cuko/products
 * 1. Wipes mistaken `expire` dates copied from legacy `statusDate` (using FieldValue.delete())
 * 2. Lifts generic categories ("Γενικά Τρόφιμα") into specific departments using Greek, English & Albanian keywords
 *
 * Usage:
 *   node scripts/clean-robert-cuko.mjs           # Safe Dry-Run (reads & prints preview only)
 *   node scripts/clean-robert-cuko.mjs --commit  # Commits updates in batches of 450
 */

import { initializeApp, cert, applicationDefault } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TARGET_SHOP_SLUG = 'robert-cuko';
const IS_COMMIT = process.argv.includes('--commit');

// Auto-detect service account JSON inside the script's folder (or project root)
const localJsonFiles = fs
  .readdirSync(__dirname)
  .filter((f) => f.endsWith('.json'))
  .map((f) => path.join(__dirname, f));

const keyPath =
  localJsonFiles[0] ||
  (fs.existsSync('./service-account.json') ? './service-account.json' : null);

if (keyPath) {
  console.log(`🔑 Using service account key: ${path.basename(keyPath)}`);
  const serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  initializeApp({ credential: cert(serviceAccount) });
} else {
  initializeApp({ credential: applicationDefault() });
}

const db = getFirestore();

// ============================================================================
// SUPERMARKET DEPARTMENTS + MULTI-LANGUAGE KEYWORDS (GREEK / ENGLISH / ALBANIAN)
// ============================================================================
const DEPARTMENT_RULES = [
  {
    id: 'cat-dairy',
    name: 'Γαλακτοκομικά & Ψυγείου',
    defaultVat: 13,
    keywords: [
      // Greek
      'γαλα', 'γάλα', 'γιαουρτι', 'γιαούρτι', 'τυρι', 'τυρί', 'φετα', 'φέτα',
      'κασερι', 'κασέρι', 'γραβιερα', 'γραβιέρα', 'κεφαλοτυρι', 'μυζηθρα', 'ανθοτυρο',
      'βουτυρο', 'βούτυρο', 'μαργαρινη', 'κρεμα γαλακτος', 'αυγα', 'αυγά',
      'αλλαντικα', 'ζαμπον', 'γαλοπουλα', 'σαλαμι', 'μπειικον', 'λουκανικο',
      // English
      'milk', 'yogurt', 'yoghurt', 'cheese', 'feta', 'gouda', 'edam', 'cheddar',
      'mozzarella', 'butter', 'margarine', 'cream', 'eggs', 'ham', 'salami', 'bacon', 'sausage',
      // Albanian
      'qumesht', 'qumësht', 'kos', 'djath', 'djathë', 'kackavall', 'kaçkavall',
      'gjize', 'gjizë', 'gjalpe', 'gjalpë', 'veze', 'vezë', 'sallam', 'proshute', 'proshutë', 'suxhuk'
    ]
  },
  {
    id: 'cat-alcohol',
    name: 'Κάβα & Μπύρες',
    defaultVat: 24,
    keywords: [
      // Greek
      'μπυρα', 'μπύρα', 'κρασι', 'κρασί', 'οινος', 'οίνος', 'ουισκι', 'ουίσκι',
      'βοτκα', 'βότκα', 'τζιν', 'ρουμι', 'τεκιλα', 'ουζο', 'ούζο', 'τσιπουρο', 'τσίπουρο',
      'ρακη', 'ρακή', 'λικερ', 'σαμπανια', 'ρετσινα',
      // English
      'beer', 'lager', 'pilsner', 'wine', 'whisky', 'whiskey', 'vodka', 'gin',
      'rum', 'tequila', 'ouzo', 'tsipouro', 'raki', 'liqueur', 'champagne', 'brandy', 'cognac',
      // Albanian
      'birre', 'birrë', 'vere', 'verë', 'raki', 'konjak', 'uiski', 'vermouth'
    ]
  },
  {
    id: 'cat-drinks',
    name: 'Αναψυκτικά & Ποτά',
    defaultVat: 13,
    keywords: [
      // Greek
      'νερο', 'νερό', 'αναψυκτικο', 'χυμος', 'χυμός', 'πορτοκαλαδα', 'λεμοναδα',
      'βυσσιναδα', 'κοκα κολα', 'σοδα', 'σόδα', 'τονικ', 'ενεργειακο', 'ισοτονικο',
      'καφες', 'καφές', 'εσπρεσο', 'φραπε', 'ελληνικος', 'τσαι', 'τσάι', 'χαμομηλι', 'κακαο',
      // English
      'water', 'juice', 'frulite', 'amita', 'motion', 'coca cola', 'cola', 'pepsi',
      'fanta', 'sprite', '7up', 'soda', 'tonic', 'ice tea', 'lipton', 'red bull', 'monster',
      'hell', 'energy drink', 'coffee', 'espresso', 'nescafe', 'jacobs', 'tea', 'cocoa',
      // Albanian
      'uje', 'ujë', 'leng', 'lëng', 'pije', 'kafe', 'caj', 'çaj', 'kakao', 'gazuar'
    ]
  },
  {
    id: 'cat-bakery-snacks',
    name: 'Αρτοποιείο & Σνακ',
    defaultVat: 13,
    keywords: [
      // Greek
      'ψωμι', 'ψωμί', 'φρυγανια', 'φρυγανιές', 'παξιμαδι', 'παξιμάδια', 'κριτσινια', 'κριτσίνια',
      'κρουασαν', 'κρουασάν', 'τσουρεκι', 'κεικ', 'κέικ', 'μπισκοτα', 'μπισκότα',
      'πατατακια', 'πατατάκια', 'γαριδακια', 'γαριδάκια', 'σοκολατα', 'σοκολάτα',
      'γκοφρετα', 'γκοφρέτα', 'καραμελες', 'τσιχλες', 'τσίχλες', 'ξηροι καρποι', 'πασατεμπος',
      // English
      'bread', 'toast', 'rusk', 'crackers', 'elite', 'croissant', 'cake', 'biscuit', 'biscuits',
      'cookies', 'oreo', 'chips', 'lays', 'ruffles', 'doritos', 'pringles', 'snacks',
      'chocolate', 'ion', 'lacta', 'kinder', 'wafer', 'candy', 'gum', 'nuts', 'peanuts', 'almonds',
      // Albanian
      'buke', 'bukë', 'biskota', 'cokollate', 'çokollatë', 'patatina', 'kikirika', 'bajame', 'arra', 'karamele', 'camcakez'
    ]
  },
  {
    id: 'cat-produce',
    name: 'Φρούτα & Λαχανικά',
    defaultVat: 13,
    keywords: [
      // Greek
      'ντοματα', 'ντομάτες', 'αγγουρι', 'αγγούρι', 'πατατες', 'πατάτες', 'κρεμμυδι', 'κρεμμύδια',
      'σκορδο', 'σκόρδο', 'πιπερια', 'πιπεριές', 'καροτο', 'καρότα', 'μαρουλι', 'μαρούλι',
      'λαχανο', 'λάχανο', 'σπανακι', 'σπανάκι', 'κολοκυθι', 'μελιτζανα',
      'μηλο', 'μήλα', 'μπανανα', 'μπανάνες', 'πορτοκαλι', 'πορτοκάλια', 'λεμονι', 'λεμόνια',
      'καρπουζι', 'πεπονι', 'σταφυλι', 'φραουλα', 'αχλαδι', 'ροδακινο',
      // English
      'tomato', 'tomatoes', 'cucumber', 'potato', 'potatoes', 'onion', 'garlic', 'pepper',
      'carrot', 'lettuce', 'cabbage', 'spinach', 'zucchini', 'eggplant',
      'apple', 'banana', 'orange', 'lemon', 'watermelon', 'melon', 'grape', 'strawberry', 'pear', 'peach',
      // Albanian
      'domate', 'kastravec', 'patate', 'qepe', 'qepë', 'hudher', 'hudhër', 'speca',
      'karota', 'sallate', 'laker', 'lakër', 'spinaq', 'kungull', 'patellxhan',
      'molle', 'mollë', 'banane', 'portokall', 'limon', 'shalqi', 'pjepër', 'rrush', 'luleshtrydhe', 'dardhe', 'pjeshke'
    ]
  },
  {
    id: 'cat-pantry',
    name: 'Τρόφιμα Παντοπωλείου',
    defaultVat: 13,
    keywords: [
      // Greek
      'μακαρονια', 'μακαρόνια', 'σπαγγετι', 'κριθαρακι', 'ζυμαρικα', 'ρυζι', 'ρύζι',
      'αλευρι', 'αλεύρι', 'ζαχαρη', 'ζάχαρη', 'αλατι', 'αλάτι', 'ελαιολαδο', 'ελαιόλαδο',
      'ηλιελαιο', 'ηλιέλαιο', 'λαδι', 'λάδι', 'ξυδι', 'ξύδι', 'ντοματοπολτος', 'πελτες',
      'φακες', 'φακές', 'φασολια', 'φασόλια', 'ρεβυθια', 'ρεβύθια', 'μελι', 'μέλι',
      'μαρμελαδα', 'πραλινα', 'μερεντα', 'τονος', 'τόνος', 'κονσερβα', 'μπαχαρικα', 'ριγανη',
      // English
      'pasta', 'spaghetti', 'macaroni', 'barilla', 'misko', 'rice', 'flour', 'sugar', 'salt',
      'olive oil', 'sunflower oil', 'oil', 'vinegar', 'tomato paste', 'passata', 'lentils',
      'beans', 'chickpeas', 'honey', 'jam', 'nutella', 'tuna', 'canned', 'spices', 'oregano', 'ketchup', 'mayo',
      // Albanian
      'makarona', 'oriz', 'miell', 'sheqer', 'kripe', 'kripë', 'vaj', 'vaj ulliri',
      'uthull', 'salce', 'salcë', 'thjerreza', 'fasule', 'qiqra', 'mjalte', 'mjaltë', 'recel', 'reçel', 'peshk ton'
    ]
  },
  {
    id: 'cat-frozen',
    name: 'Κατεψυγμένα',
    defaultVat: 13,
    keywords: [
      // Greek
      'κατεψυγμενο', 'κατεψυγμένα', 'παγωτο', 'παγωτό', 'φυλλο', 'σφολιατα', 'πιτσα', 'πίτσα',
      'κοτομπουκιες', 'μπιφτεκι', 'αρακας', 'αρακάς', 'φασολακια', 'μπαμιες',
      // English
      'frozen', 'ice cream', 'pizza', 'puff pastry', 'nuggets', 'burger', 'peas', 'green beans',
      // Albanian
      'ngrire', 'ngrirë', 'akullore', 'pica', 'bizele', 'mashurka'
    ]
  },
  {
    id: 'cat-cleaning',
    name: 'Καθαριστικά & Χαρτικά',
    defaultVat: 24,
    keywords: [
      // Greek
      'απορρυπαντικο', 'μαλακτικο', 'χλωρινη', 'χλωρίνη', 'καθαριστικο', 'πιατων', 'πιάτων',
      'χαρτι υγειας', 'χαρτί υγείας', 'χαρτι κουζινας', 'χαρτοπετσετες', 'μωρομαντηλα',
      'σακουλες απορριμματων', 'σφουγγαρι', 'αλουμινοχαρτο', 'μεμβρανη',
      // English
      'detergent', 'softener', 'bleach', 'cleaner', 'fairy', 'ariel', 'skip', 'lenor', 'ajax', 'dettol',
      'toilet paper', 'kitchen roll', 'napkins', 'tissues', 'baby wipes', 'trash bags', 'sponge', 'foil',
      // Albanian
      'detergjent', 'zbutes', 'zbardhues', 'klor', 'pastrues', 'leter higjienike', 'letër higjienike',
      'leter kuzhine', 'peceta', 'qese plehrash', 'sfungjer'
    ]
  },
  {
    id: 'cat-personal-care',
    name: 'Προσωπική Περιποίηση',
    defaultVat: 24,
    keywords: [
      // Greek
      'σαμπουαν', 'σαμπουάν', 'αφρολουτρο', 'αφρόλουτρο', 'σαπουνι', 'σαπούνι',
      'οδοντοκρεμα', 'οδοντόκρεμα', 'οδοντοβουρτσα', 'αποσμητικο', 'αποσμητικό',
      'ξυραφακια', 'σερβιετες', 'πανες', 'πάνες', 'κρεμα',
      // English
      'shampoo', 'shower gel', 'soap', 'dove', 'nivea', 'pantene', 'head shoulders',
      'toothpaste', 'colgate', 'toothbrush', 'deodorant', 'rexona', 'razor', 'gillette', 'pads', 'diapers', 'pampers',
      // Albanian
      'shampo', 'xhel dushi', 'sapun', 'paste dhembesh', 'pastë dhëmbësh', 'furce dhembesh',
      'deodorant', 'brisk rroje', 'peceta higjienike', 'pelena'
    ]
  },
  {
    id: 'cat-tobacco-kiosk',
    name: 'Καπνικά & Ψιλικά',
    defaultVat: 24,
    keywords: [
      // Greek
      'τσιγαρα', 'τσιγάρα', 'καπνος', 'καπνός', 'χαρτακια', 'φιλτρακια', 'αναπτηρας', 'αναπτήρας',
      'μπαταριες', 'μπαταρίες', 'καρτα',
      // English
      'cigarettes', 'tobacco', 'rolling papers', 'filters', 'lighter', 'bic', 'batteries', 'duracell', 'iqos', 'heets', 'terea',
      // Albanian
      'cigare', 'duhan', 'letra cigaresh', 'filtra', 'cakmak', 'çakmak', 'bateri'
    ]
  }
];

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip Greek accents & Albanian diacritics (ë -> e, ç -> c)
    .replace(/[^a-z0-9α-ω\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyProduct(name, currentCatId, currentCatName, currentVat) {
  const normName = normalizeText(name);
  const isGeneric =
    !currentCatId ||
    currentCatId === 'cat-general' ||
    /^(γενικα τροφιμα|general|other|λοιπα|διαφορα)$/i.test(normalizeText(currentCatName));

  // If already in a specific non-general department, preserve it unless keyword strongly matches
  for (const dept of DEPARTMENT_RULES) {
    for (const kw of dept.keywords) {
      const normKw = normalizeText(kw);
      // Match whole word or clear prefix
      const regex = new RegExp(`(^|\\s)${normKw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$|s|ες|α|ια|ου)`, 'i');
      if (regex.test(normName)) {
        return {
          categoryId: dept.id,
          categoryName: dept.name,
          vatRate: [0, 6, 13, 24].includes(Number(currentVat)) ? Number(currentVat) : dept.defaultVat,
          matchedKeyword: kw,
          lifted: isGeneric || currentCatId !== dept.id
        };
      }
    }
  }

  return {
    categoryId: currentCatId || 'cat-general',
    categoryName: currentCatName || 'Γενικά Τρόφιμα',
    vatRate: [0, 6, 13, 24].includes(Number(currentVat)) ? Number(currentVat) : 13,
    matchedKeyword: null,
    lifted: false
  };
}

async function run() {
  console.log(`\n🔍 Scanning /tenants/${TARGET_SHOP_SLUG}/products (${IS_COMMIT ? 'COMMIT MODE' : 'DRY-RUN MODE'})...\n`);

  const colRef = db.collection('tenants').doc(TARGET_SHOP_SLUG).collection('products');
  const snap = await colRef.get();

  console.log(`📦 Total products found: ${snap.size}`);

  let expireWipedCount = 0;
  let categoryLiftedCount = 0;
  const deptBreakdown = {};
  const updates = [];

  snap.forEach((docSnap) => {
    const d = docSnap.data();
    const exp = String(d.expire || '').trim();

    const hasAnyExpire = exp.length > 0 || 'expire' in d || 'expireDate' in d;
    const hasStatusDateField = 'statusDate' in d;

    const classification = classifyProduct(d.name, d.categoryId, d.categoryName, d.vatRate);
    deptBreakdown[classification.categoryName] = (deptBreakdown[classification.categoryName] || 0) + 1;

    const patch = {};
    let needsUpdate = false;

    if (hasAnyExpire) {
      patch.expire = FieldValue.delete();
      patch.expireDate = FieldValue.delete();
      expireWipedCount++;
      needsUpdate = true;
    }
    if (hasStatusDateField) {
      patch.statusDate = FieldValue.delete();
      needsUpdate = true;
    }
    if (classification.lifted) {
      patch.categoryId = classification.categoryId;
      patch.categoryName = classification.categoryName;
      categoryLiftedCount++;
      needsUpdate = true;
    }

    if (needsUpdate) {
      patch.updatedAt = new Date().toISOString();
      updates.push({
        ref: docSnap.ref,
        name: d.name,
        oldCat: d.categoryName,
        newCat: classification.categoryName,
        kw: classification.matchedKeyword,
        wipedExpire: exp || '(empty field)',
        patch
      });
    }
  });

  console.log(`🧹 Mistaken 2024/2025 expire dates to wipe: ${expireWipedCount}`);
  console.log(`🏷️  Products lifted into specific categories:  ${categoryLiftedCount}`);
  console.log('\n📊 Resulting Department Distribution:');
  Object.entries(deptBreakdown)
    .sort((a, b) => b[1] - a[1])
    .forEach(([dept, count]) => console.log(`   - ${dept.padEnd(28)} : ${count}`));

  console.log('\n🔎 Sample 15 Changes:');
  updates.slice(0, 15).forEach((u) => {
    console.log(
      `   • "${u.name}" | Cat: ${u.oldCat} -> ${u.newCat}${u.kw ? ` [${u.kw}]` : ''} | Expire wiped: ${u.wipedExpire || 'no'}`
    );
  });

  if (!IS_COMMIT) {
    console.log('\n✅ Dry-Run complete. No documents were modified.');
    console.log('👉 Run with --commit to apply these updates to Firestore:\n   node scripts/clean-robert-cuko.mjs --commit\n');
    return;
  }

  console.log(`\n🚀 Committing ${updates.length} document updates in batches of 450...`);
  const CHUNK_SIZE = 450;
  for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
    const chunk = updates.slice(i, i + CHUNK_SIZE);
    const batch = db.batch();
    for (const item of chunk) {
      batch.update(item.ref, item.patch);
    }
    await batch.commit();
    console.log(`   ✔ Committed ${Math.min(i + CHUNK_SIZE, updates.length)} / ${updates.length}`);
  }

  console.log('\n🎉 All updates committed! Reload http://localhost:4200/pos?shop=robert-cuko to sync IndexedDB.\n');
}

run().catch((err) => {
  console.error('❌ Script failed:', err);
  process.exit(1);
});