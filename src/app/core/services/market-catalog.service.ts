import { Injectable, signal, inject } from '@angular/core';
import { 
  Firestore, 
  collection, 
  getDocs, 
  doc, 
  setDoc 
} from '@angular/fire/firestore';
import { marketDb } from '../db/market-db';
import { 
  Product, 
  Category, 
  normalizeDateToInput, 
  SUPERMARKET_DEPARTMENTS, 
  MasterCategory 
} from '../models/market.models';
import { TenantConfigService } from './tenant-config.service';

export interface ExternalProductMatch {
  barcode: string;
  name: string;
  brand?: string;
  categoryId: string;
  categoryName: string;
  imageUrl?: string;
  suggestedVatRate: number;
  suggestedPrice?: number;
}

@Injectable({ providedIn: 'root' })
export class MarketCatalogService {
  private firestore = inject(Firestore);
  private tenantConfig = inject(TenantConfigService);

  public products = signal<Product[]>([]);
  public categories = signal<Category[]>([]);
  public readonly departments: MasterCategory[] = SUPERMARKET_DEPARTMENTS;
  public isSearchingExternal = signal<boolean>(false);

  /**
   * Syncs products from Firestore scoped to the active tenant/store:
   * /tenants/{shopSlug}/products
   */
  public async syncFromCloud(): Promise<number> {
    const activeStoreCode = this.tenantConfig.activeShop().code || 'mar-market';
    console.log(`[MarketCatalog] Fetching subcollection /tenants/${activeStoreCode}/products...`);
    
    // Direct subcollection reference (Clean, isolated, no where() filters required)
    const subColRef = collection(this.firestore, 'tenants', activeStoreCode, 'products');
    const snap = await getDocs(subColRef);

    if (snap.empty) {
      console.warn(`[MarketCatalog] No products found in /tenants/${activeStoreCode}/products.`);
      return 0;
    }

    const fetchedProducts: Product[] = [];
    snap.forEach(docSnap => {
      const raw = docSnap.data() as any;
      const cleanDate = normalizeDateToInput(raw.statusDate || raw.expire || raw.expireDate);
      
      fetchedProducts.push({
        ...raw,
        id: String(raw.id || docSnap.id),
        barcode: String(raw.barcode || raw.id || docSnap.id).trim(),
        statusDate: cleanDate,
        expire: cleanDate,
        storeId: activeStoreCode,
        _syncStatus: 'synced'
      });
    });

    // Save into this store's isolated IndexedDB
    await marketDb.products.bulkPut(fetchedProducts);

    // Refresh active catalog signal
    await this.loadInitialCatalog();

    return this.products().length;
  }

  public getCategoryName(categoryId?: string): string {
    const found = this.departments.find(d => d.id === categoryId);
    return found ? found.name : 'Παντοπωλείο & Τρόφιμα';
  }

  public getCategoryIcon(categoryId?: string): string {
    const found = this.departments.find(d => d.id === categoryId);
    return found ? found.icon : '🥫';
  }

  public async loadInitialCatalog(): Promise<void> {
    const [allProds, cats] = await Promise.all([
      marketDb.products.toArray(),
      marketDb.categories.toArray()
    ]);

    const activeProducts = (allProds || []).filter(p => p.isActive !== false);
    this.products.set(activeProducts);

    if (cats && cats.length > 0) {
      this.categories.set(cats);
    } else {
      const derivedCats: Category[] = this.departments.map(d => ({
        id: String(d.id || 'cat-gen'),
        name: d.name
      }));
      this.categories.set(derivedCats);
    }
  }

  public getByBarcode(barcode: string): Product | undefined {
    const clean = barcode.trim();
    return this.products().find(p => p.barcode === clean);
  }

  public getProductByAnyIdentifier(queryStr: string): Product | undefined {
    const q = queryStr.trim().toLowerCase();
    if (!q) return undefined;

    return this.products().find(p => {
      const barcodeMatch = p.barcode?.toLowerCase() === q;
      const skuMatch = p.sku ? String(p.sku).toLowerCase() === q : false;
      const idMatch = p.id !== undefined && String(p.id).toLowerCase() === q;
      const nameMatch = p.name?.toLowerCase().includes(q);

      return barcodeMatch || skuMatch || idMatch || nameMatch;
    });
  }

  public getCategoryPlaceholderSvg(categoryId?: string): string {
    return 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="none" stroke="%2364748b" stroke-width="1.5"><rect width="18" height="18" x="3" y="3" rx="3" fill="%230f172a"/><circle cx="9" cy="9" r="2" stroke="%2310b981"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" stroke="%2310b981"/></svg>';
  }

  public getProductImageUrl(product: Partial<Product>): string {
    const direct = product.imageUrl || product.image;
    if (direct && direct.trim().length > 0) {
      return direct.trim();
    }

    const barcode = String(product.barcode || product.id || '').trim();
    if (barcode && barcode.length >= 3) {
      return `/products/${barcode}.webp`;
    }

    return this.getCategoryPlaceholderSvg(product.categoryId);
  }

  public async fetchFromOpenFoodFacts(barcode: string): Promise<ExternalProductMatch | null> {
    const clean = (barcode || '').trim();
    if (!clean || clean.length < 6) return null;

    if (/^(28|29)\d{10,11}$/.test(clean)) {
      return null;
    }

    const endpoints = [
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(clean)}.json`,
      `https://world.openfoodfacts.org/api/v0/product/${clean}.json`
    ];

    for (const url of endpoints) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2200);

      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: {
            'Accept': 'application/json',
            'User-Agent': 'MaranthMarketPOS/1.0 (Angular-PWA)'
          },
          signal: controller.signal
        });

        if (!res.ok) continue;

        const data = await res.json();
        if (data?.status === 1 && data.product) {
          const p = data.product;

          const rawName = p.product_name_el || p.generic_name_el || p.product_name || p.generic_name || '';
          const brand = p.brands ? p.brands.split(',')[0].trim() : '';
          let finalName = rawName || brand || `Είδος ${clean}`;

          if (brand && rawName && !rawName.toLowerCase().includes(brand.toLowerCase())) {
            finalName = `${brand} ${rawName}`;
          }

          let categoryId = 'cat-pantry';
          let suggestedVat = 13;

          const categoryText = [
            p.categories || '',
            p.categories_tags ? p.categories_tags.join(' ') : '',
            p.product_name || '',
            brand || ''
          ].join(' ').toLowerCase();

          if (/τσιγάρ|καπν|καπνος|πουρο|τσιγαριλ|καπνοβιομηχαν|καρελια|marlboro|karelia|winston|camel|heets|terea|glo|neo|vape|iqos|tobacco|cigar|cigarette|rolling paper|χαρτακια|φιλτρακια|αναπτηρ/i.test(categoryText)) {
            categoryId = 'cat-tobacco';
            suggestedVat = 0;
          } else if (/γάλα|τυρί|dairy|cheese|milk|yogurt|γιαούρτι|φέτα|αυγά|αλλαντικ|ζαμπον/i.test(categoryText)) {
            categoryId = 'cat-dairy';
            suggestedVat = 13;
          } else if (/ψωμί|bread|μπισκότ|snack|biscuit|chocolate|chips|cookie|σοκολάτ|κρουασάν/i.test(categoryText)) {
            categoryId = 'cat-bakery';
            suggestedVat = 24;
          } else if (/αναψυκτικ|drink|beverage|soda|cola|juice|νερό|water|χυμός|beer|wine|μπύρα|κρασί|alcohol/i.test(categoryText)) {
            categoryId = 'cat-drinks';
            suggestedVat = 24;
          } else if (/καθαριστικ|απορρυπαντικ|clean|detergent|paper|χαρτί|σαπούνι/i.test(categoryText)) {
            categoryId = 'cat-cleaning';
            suggestedVat = 24;
          } else if (/σκυλ|γατ|pet|dog|cat|ζωοτροφ/i.test(categoryText)) {
            categoryId = 'cat-pets';
            suggestedVat = 24;
          } else if (/μήλα|μπανάν|ντομάτ|πατάτ|fruit|vegetable|λαχανικ|φρούτ/i.test(categoryText)) {
            categoryId = 'cat-fruit';
            suggestedVat = 13;
          }

          return {
            barcode: clean,
            name: finalName.trim(),
            brand,
            categoryId,
            categoryName: this.getCategoryName(categoryId),
            imageUrl: p.image_front_small_url || p.image_url || '',
            suggestedVatRate: suggestedVat,
            suggestedPrice: suggestedVat === 0 ? 4.50 : 1.50
          };
        }
      } catch {
        // Fallback endpoint
      } finally {
        clearTimeout(timer);
      }
    }

    return null;
  }

  public async autoRegisterProduct(params: {
    barcode: string;
    name: string;
    categoryId?: string;
    categoryName?: string;
    price: number;
    vatRate: number;
    imageUrl?: string;
  }): Promise<Product> {
    const assignedCatId = params.categoryId || 'cat-pantry';
    const activeStoreCode = this.tenantConfig.activeShop().code || 'mar-market';
    const prodId = `PROD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6)}`;

    const newProd: Product = {
      id: prodId,
      barcode: params.barcode.trim(),
      sku: params.barcode.trim(),
      name: params.name.trim(),
      storeId: activeStoreCode,
      categoryId: assignedCatId,
      categoryName: params.categoryName || this.getCategoryName(assignedCatId),
      price: Number(params.price.toFixed(2)),
      costPrice: Number((params.price * 0.7).toFixed(2)),
      purchasePrice: Number((params.price * 0.7).toFixed(2)),
      vatRate: params.vatRate !== undefined ? params.vatRate : 13,
      stockQuantity: 10,
      stock: 10,
      image: params.imageUrl || '',
      imageUrl: params.imageUrl || '',
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      _syncStatus: 'dirty'
    };

    // 1. Add to local IndexedDB
    await marketDb.products.add(newProd);

    // 2. Write to Firestore subcollection: /tenants/{shopSlug}/products/{prodId}
    try {
      const prodDocRef = doc(this.firestore, 'tenants', activeStoreCode, 'products', prodId);
      await setDoc(prodDocRef, newProd);
    } catch (e) {
      console.warn('[MarketCatalog] Could not immediately upload new product to Firestore subcollection:', e);
    }

    await this.loadInitialCatalog();
    return newProd;
  }

  public async updateCategoryName(categoryId: string, newName: string): Promise<void> {
    const trimmed = newName.trim();
    if (!categoryId || !trimmed) return;

    await marketDb.transaction('rw', [marketDb.categories, marketDb.products], async () => {
      if (marketDb.categories) {
        await marketDb.categories.update(categoryId, { name: trimmed });
      }

      const prods = await marketDb.products.where('categoryId').equals(categoryId).toArray();
      for (const p of prods) {
        if (p.id !== undefined) {
          await marketDb.products.update(p.id, { 
            categoryName: trimmed,
            _syncStatus: 'dirty' 
          });
        }
      }
    });

    await this.loadInitialCatalog();
  }

  public async autoInferCategoryNames(): Promise<void> {
    const list = await marketDb.products.toArray();
    const toUpdate: Product[] = [];

    const keywordRules: { match: RegExp; catId: string; vatRate: number }[] = [
      { 
        match: /τσιγάρ|καπν|καπνος|πουρο|τσιγαριλ|καρελια|marlboro|karelia|winston|camel|heets|terea|glo|neo|vape|iqos|tobacco|cigar|cigarette|rolling paper|χαρτακια|φιλτρακια|αναπτηρ/i, 
        catId: 'cat-tobacco', 
        vatRate: 0 
      },
      { match: /γάλα|τυρί|φέτα|γιαούρτι|βούτυρο|αλλαντικ|ζαμπον|milk|cheese|feta|yogurt/i, catId: 'cat-dairy', vatRate: 13 },
      { match: /ψωμί|bread|μπισκότ|σνακ|σοκολάτ|κρουασάν|chips|snack|chocolate|biscuit/i, catId: 'cat-bakery', vatRate: 24 },
      { match: /cola|νερό|αναψυκτικό|χυμός|soda|water|juice|μπύρα|κρασί|beer|wine|ποτό/i, catId: 'cat-drinks', vatRate: 24 },
      { match: /skip|ariel|fairy|απορρυπαντικό|χαρτί|clean|soap|καθαριστικ/i, catId: 'cat-cleaning', vatRate: 24 },
      { match: /σκυλ|γατ|pet|dog|cat|ζωοτροφ/i, catId: 'cat-pets', vatRate: 24 },
      { match: /μήλα|μπανάνες|ντομάτες|πατάτες|apple|banana|tomato|φρούτ|λαχανικ/i, catId: 'cat-fruit', vatRate: 13 }
    ];

    for (const prod of list) {
      const isUnmapped = !prod.categoryId || 
                         prod.categoryId === '5614' || 
                         prod.categoryId === 'CAT-GEN' || 
                         prod.categoryId.startsWith('CAT-') ||
                         !this.departments.some(d => d.id === prod.categoryId);

      if (isUnmapped) {
        let targetCatId = 'cat-pantry';
        let suggestedVat = prod.vatRate ?? 13;

        for (const rule of keywordRules) {
          if (rule.match.test(prod.name)) {
            targetCatId = rule.catId;
            suggestedVat = rule.vatRate;
            break;
          }
        }

        toUpdate.push({
          ...prod,
          categoryId: targetCatId,
          categoryName: this.getCategoryName(targetCatId),
          vatRate: suggestedVat,
          updatedAt: new Date().toISOString(),
          _syncStatus: 'dirty'
        });
      }
    }

    if (toUpdate.length > 0) {
      await marketDb.products.bulkPut(toUpdate);
      await this.loadInitialCatalog();
    }
  }

 /**
   * Single source of truth for mapping Greek/English category labels or product names
   * to SUPERMARKET_DEPARTMENTS IDs and standard Greek VAT rates (24, 17, 13, 9, 6, 4, 0).
   */
  public inferDepartmentAndVat(
    categoryOrText: string,
    explicitVat?: number | null
  ): { categoryId: string; categoryName: string; vatRate: number } {
    const clean = (categoryOrText || '').trim();
    const lower = clean.toLowerCase();
    const hasExplicitVat =
      explicitVat !== undefined && explicitVat !== null && Number.isFinite(explicitVat);

    // 1. Exact ID match
    const byId = this.departments.find(d => String(d.id).toLowerCase() === lower);
    if (byId) {
      const defaultVat = ['cat-dairy', 'cat-fruit', 'cat-pantry'].includes(String(byId.id))
        ? 13
        : byId.id === 'cat-tobacco'
        ? 0
        : 24;
      return {
        categoryId: String(byId.id),
        categoryName: byId.name,
        vatRate: hasExplicitVat ? Number(explicitVat) : defaultVat
      };
    }

    // 2. Unified Greek + English keyword rules (specific rules first)
    const rules: { match: RegExp; catId: string; vatRate: number }[] = [
      {
        match: /τσιγάρ|καπν|καπνος|πουρο|τσιγαριλ|καρελια|marlboro|karelia|winston|camel|heets|terea|glo|neo|vape|iqos|tobacco|cigar|cigarette|rolling paper|χαρτακια|φιλτρακια|αναπτηρ|ψιλικ/i,
        catId: 'cat-tobacco',
        vatRate: 0
      },
      {
        match: /βιβλ|εφημεριδ|περιοδικ|τυπος|book|magazine|newspaper|press/i,
        catId: 'cat-pantry',
        vatRate: 6
      },
      {
        match: /γαλακτοκομ|γάλα|τυρί|φέτα|γιαούρτι|βούτυρο|αλλαντικ|ζαμπον|αυγά|dairy|milk|cheese|feta|yogurt/i,
        catId: 'cat-dairy',
        vatRate: 13
      },
      {
        match: /μαναβικ|οπωροπωλ|μήλα|μπανάν|ντομάτ|πατάτ|apple|banana|tomato|φρούτ|λαχανικ|fruit|veg/i,
        catId: 'cat-fruit',
        vatRate: 13
      },
      {
        match: /νερό|εμφιαλωμ|water/i,
        catId: 'cat-drinks',
        vatRate: 13
      },
      {
        match: /αρτοποι|ψωμί|bread|μπισκότ|σνακ|σοκολάτ|κρουασάν|chips|snack|chocolate|biscuit|bakery/i,
        catId: 'cat-bakery',
        vatRate: 24
      },
      {
        match: /αναψυκτικ|cola|χυμός|soda|juice|μπύρα|κρασί|beer|wine|ποτό|drink|beverage|καφε/i,
        catId: 'cat-drinks',
        vatRate: 24
      },
      {
        match: /καθαριστικ|χαρτικ|skip|ariel|fairy|απορρυπαντικό|χαρτί|clean|detergent|soap/i,
        catId: 'cat-cleaning',
        vatRate: 24
      },
      {
        match: /κατοικιδ|ζωοτροφ|σκυλ|γατ|pet|dog|cat/i,
        catId: 'cat-pets',
        vatRate: 24
      },
      {
        match: /ζυμαρικ|παντοπωλ|τροφিম|οσπρ|κονσερβ|pantry|grocery/i,
        catId: 'cat-pantry',
        vatRate: 13
      }
    ];

    for (const rule of rules) {
      if (rule.match.test(lower)) {
        return {
          categoryId: rule.catId,
          categoryName: this.getCategoryName(rule.catId),
          vatRate: hasExplicitVat ? Number(explicitVat) : rule.vatRate
        };
      }
    }

    return {
      categoryId: 'cat-pantry',
      categoryName: this.getCategoryName('cat-pantry'),
      vatRate: hasExplicitVat ? Number(explicitVat) : 13
    };
  }

  /**
   * Batch-syncs imported or bulk-updated products directly to Firestore
   * /tenants/{shopSlug}/products in chunks of 450 docs (staying safely under Firestore's 500-op limit).
   */
  public async batchSyncProductsToCloud(products: Product[]): Promise<void> {
    if (!products || products.length === 0) return;
    const activeStoreCode = this.tenantConfig.activeShop().code || 'mar-market';
    const { writeBatch } = await import('@angular/fire/firestore');

    const CHUNK_SIZE = 450;
    for (let i = 0; i < products.length; i += CHUNK_SIZE) {
      const chunk = products.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(this.firestore);

      for (const prod of chunk) {
        const docId = String(prod.id || prod.barcode);
        const ref = doc(this.firestore, 'tenants', activeStoreCode, 'products', docId);
        const syncedProd: Product = {
          ...prod,
          id: docId,
          storeId: activeStoreCode,
          _syncStatus: 'synced'
        };
        batch.set(ref, syncedProd, { merge: true });
      }

      await batch.commit();
      await marketDb.products.bulkPut(
        chunk.map(p => ({ ...p, storeId: activeStoreCode, _syncStatus: 'synced' as const }))
      );
    }
  }
}