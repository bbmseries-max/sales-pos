import { Injectable, inject } from '@angular/core';
import {
  Firestore,
  collection,
  getDocs,
  doc,
  setDoc,
  writeBatch,
  deleteField
} from '@angular/fire/firestore';
import { marketDb } from '../db/market-db';
import {
  Product,
  SUPERMARKET_DEPARTMENTS,
  normalizeDateToInput
} from '../models/market.models';
import { MarketCatalogService } from './market-catalog.service';

export interface MigrationPreviewItem {
  sourceId: string;
  barcode: string;
  name: string;
  legacyCategoryId: string;
  mappedCategoryId: string;
  mappedCategoryName: string;
  legacyTaxRate: any;
  normalizedVatRate: number;
  price: number;
  costPrice: number;
  stockQuantity: number;
  expire?: string;
  isWeighted: boolean;
  wasInactiveFlagged: boolean;
  warnings: string[];
  normalizedProduct: Product;
}

export interface LegacyMigrationOptions {
  sourceTenantField?: string;
  sourceTenantValue?: string;
  recoverInactiveWithActiveStatus?: boolean;
}

export interface MigrationSummary {
  totalSourceDocs: number;
  readyCount: number;
  skippedCount: number;
  vatAutoFixedCount: number;
  categoryAutoMappedCount: number;
  inactiveRecoveredCount: number;
  items: MigrationPreviewItem[];
}

@Injectable({ providedIn: 'root' })
export class LegacyMigrationService {
  private firestore = inject(Firestore);
  private catalogService = inject(MarketCatalogService);

  /**
   * Normalizes a single raw Firestore document from your personal app (or any external POS JSON)
   * into a clean, multi-tenant Maranth POS Product.
   */
  public normalizeLegacyRecord(
    raw: Record<string, any>,
    docId: string,
    targetShopSlug: string,
    options: { recoverInactiveWithActiveStatus?: boolean } = { recoverInactiveWithActiveStatus: true }
  ): MigrationPreviewItem | null {
    const warnings: string[] = [];

    const barcode = String(raw['barcode'] || raw['ean'] || raw['sku'] || docId || '')
      .replace(/\s+/g, '')
      .trim();
    const name = String(raw['name'] || raw['title'] || raw['description'] || '').trim();

    if (!barcode || !name) {
      return null; // Unusable record
    }

    // 1. Normalize taxRate / vatRate (handles 0.13, 0.06000000000000005, 1.13, 13, "13%", or missing)
    const rawTax = raw['vatRate'] ?? raw['taxRate'] ?? raw['vat'];
    let parsedVat: number | null = null;
    if (rawTax !== undefined && rawTax !== null && String(rawTax).trim() !== '') {
      const num = parseFloat(String(rawTax).replace('%', '').replace(',', '.'));
      if (!isNaN(num)) {
        if (num > 0 && num < 1) {
          parsedVat = Math.round(num * 100); // 0.06000000000000005 -> 6, 0.13 -> 13
        } else if (num > 1 && num < 2) {
          parsedVat = Math.round((num - 1) * 100); // 1.13 -> 13
        } else {
          parsedVat = Math.round(num);
        }
      }
    }

    // 1. Validate against all 7 Greek VAT rates (Mainland 24/13/6% + Island 17/9/4% + 0%)
    const hasValidExplicitVat =
      parsedVat !== null && [0, 4, 6, 9, 13, 17, 24].includes(parsedVat);

    // 2. Resolve Department & fallback VAT
    // Ignore generic legacy categoryName ("Γενικά Τρόφιμα") so product name keywords can lift it into a specific department
    const legacyCatId = String(raw['categoryId'] ?? '').trim();
    const legacyCatName = String(raw['categoryName'] ?? '').trim();
    const isGenericCatName = /^(γενικά\s*τρόφιμα|general|other|λοιπά|διάφορα)$/i.test(legacyCatName);
    const isValidDepartmentId = SUPERMARKET_DEPARTMENTS.some(d => d.id === legacyCatId);

    const lookupHint = isValidDepartmentId
      ? legacyCatId
      : isGenericCatName
        ? name
        : `${legacyCatName} ${name}`.trim();

    const inferred = this.catalogService.inferDepartmentAndVat(
      lookupHint,
      hasValidExplicitVat ? parsedVat : null
    );

    if (!isValidDepartmentId) {
      warnings.push(`Κατηγορία "${legacyCatName || legacyCatId || 'κενή'}" → ${inferred.categoryName}`);
    }
    if (!hasValidExplicitVat || (typeof rawTax === 'number' && rawTax < 1)) {
      warnings.push(`ΦΠΑ "${rawTax ?? 'κενό'}" → ${inferred.vatRate}%`);
    }

    // 3. Prices & Cost (comma-decimal safe)
    const parseCleanFloat = (val: unknown, fallback = 0): number => {
      if (val === undefined || val === null) return fallback;
      const num = parseFloat(String(val).replace(/[€$\s]/g, '').replace(',', '.'));
      return Number.isFinite(num) ? num : fallback;
    };

    const price = Number(parseCleanFloat(raw['price'], 0).toFixed(2));
    const rawCost = raw['costPrice'] ?? raw['purchasePrice'] ?? raw['wholesalePrice'];
    const costPrice =
      rawCost !== undefined && rawCost !== null && String(rawCost).trim() !== ''
        ? Number(parseCleanFloat(rawCost, 0).toFixed(2))
        : Number((price * 0.7).toFixed(2));

    if (price <= 0) {
      warnings.push('Τιμή λιανικής 0.00€');
    }

    // 4. Stock & Weighted flag
    const stockQuantity = parseCleanFloat(raw['stockQuantity'] ?? raw['stock'], 0);
    const isWeighted =
      Boolean(raw['isWeighted']) || /^2[89]\d{11}$/.test(barcode);

    // 5. Genuine Expiry Date ONLY — pass raw value (supports Firestore Timestamp, Date, ISO, DD/MM/YYYY)
    const rawExpireValue = raw['expire'] ?? raw['expireDate'] ?? raw['expiryDate'];
    const cleanExpire = normalizeDateToInput(rawExpireValue) || undefined;

    // 6. Active flag reconciliation (re-activates items with isActive: false when status === "Active")
    const statusStr = String(raw['status'] || '').trim().toLowerCase();
    const wasInactiveFlagged = raw['isActive'] === false;
    const isActive =
      wasInactiveFlagged && options.recoverInactiveWithActiveStatus && statusStr === 'active'
        ? true
        : raw['isActive'] !== false;

    if (wasInactiveFlagged && isActive) {
      warnings.push('Ενεργοποιήθηκε (status: Active)');
    }

    const nowIso = new Date().toISOString();
    const cleanId = String(raw['id'] || docId || barcode).trim();
    const cleanBrand = String(raw['brand'] ?? '').trim();
    const cleanImage = String(raw['imageUrl'] ?? raw['image'] ?? '').trim();
    const cleanShelf = String(raw['shelfLocation'] ?? '').trim();
    const cleanNotes = String(raw['notes'] ?? '').trim();

    const normalizedProduct: Product = {
      id: cleanId,
      barcode,
      sku: String(raw['sku'] || barcode).trim(),
      name,
      price,
      costPrice,
      purchasePrice: costPrice,
      vatRate: inferred.vatRate,
      stockQuantity,
      stock: stockQuantity,
      categoryId: inferred.categoryId,
      categoryName: inferred.categoryName,
      brand: cleanBrand || undefined,
      imageUrl: cleanImage || undefined,
      image: cleanImage || undefined,
      shelfLocation: cleanShelf || undefined,
      expire: cleanExpire,
      isWeighted,
      isActive,
      isPinned: Boolean(raw['isPinned']),
      notes: cleanNotes || undefined,
      tenantId: targetShopSlug,
      storeId: targetShopSlug,
      createdAt: raw['createdAt'] || nowIso,
      updatedAt: nowIso,
      _syncStatus: 'synced'
    };

    return {
      sourceId: cleanId,
      barcode,
      name,
      legacyCategoryId: legacyCatId,
      mappedCategoryId: inferred.categoryId,
      mappedCategoryName: inferred.categoryName,
      legacyTaxRate: rawTax,
      normalizedVatRate: inferred.vatRate,
      price,
      costPrice,
      stockQuantity,
      expire: cleanExpire || '',
      isWeighted,
      wasInactiveFlagged,
      warnings,
      normalizedProduct
    };
  }

  /**
   * STEP 1 (Dry Run): Reads from your personal Firestore collection (e.g. 'products')
   * without modifying anything and returns a complete preview report.
   */
  public async previewMigrationFromFirestore(
    sourceCollectionPath: string,
    targetShopSlug: string,
    optionsOrRecoverFlag: boolean | LegacyMigrationOptions = true
  ): Promise<MigrationSummary> {
    const opts: LegacyMigrationOptions =
      typeof optionsOrRecoverFlag === 'boolean'
        ? { recoverInactiveWithActiveStatus: optionsOrRecoverFlag }
        : optionsOrRecoverFlag;

    const { query, where } = await import('@angular/fire/firestore');
    const segments = sourceCollectionPath.split('/').filter(Boolean);
    const colRef = collection(this.firestore, segments[0], ...segments.slice(1));

    const tenantField = (opts.sourceTenantField || '').trim();
    const tenantVal = (opts.sourceTenantValue || '').trim();

    const q =
      tenantField && tenantVal
        ? query(colRef, where(tenantField, '==', tenantVal))
        : query(colRef);

    const snap = await getDocs(q);

    const byBarcode = new Map<string, MigrationPreviewItem>();
    let skippedCount = 0;
    let vatAutoFixedCount = 0;
    let categoryAutoMappedCount = 0;
    let inactiveRecoveredCount = 0;

    snap.forEach(docSnap => {
      const item = this.normalizeLegacyRecord(
        docSnap.data(),
        docSnap.id,
        targetShopSlug,
        { recoverInactiveWithActiveStatus: opts.recoverInactiveWithActiveStatus ?? true }
      );

      if (!item) {
        skippedCount++;
        return;
      }

      if (typeof item.legacyTaxRate === 'number' && item.legacyTaxRate < 1) {
        vatAutoFixedCount++;
      }
      if (!SUPERMARKET_DEPARTMENTS.some(d => d.id === item.legacyCategoryId)) {
        categoryAutoMappedCount++;
      }
      if (item.wasInactiveFlagged && item.normalizedProduct.isActive) {
        inactiveRecoveredCount++;
      }

      const existing = byBarcode.get(item.barcode);
      if (!existing || (!existing.normalizedProduct.isActive && item.normalizedProduct.isActive)) {
        byBarcode.set(item.barcode, item);
      }
    });

    const items = Array.from(byBarcode.values());

    return {
      totalSourceDocs: snap.size,
      readyCount: items.length,
      skippedCount,
      vatAutoFixedCount,
      categoryAutoMappedCount,
      inactiveRecoveredCount,
      items
    };
  }

  /**
   * Optional Helper: Provisions a test tenant store document in Firestore (/tenants/{shopSlug})
   * matching the structure expected by TenantConfigService & your Dashboard app.
   */
  public async ensureTestTenantDocument(params: {
    shopSlug: string;
    name: string;
    afm: string;
    adminPinHash?: string;
    trialDays?: number;
  }): Promise<void> {
    const now = new Date();
    const expires = new Date(now.getTime() + (params.trialDays ?? 30) * 24 * 60 * 60 * 1000);

    const tenantRef = doc(this.firestore, 'tenants', params.shopSlug);
    await setDoc(
      tenantRef,
      {
        code: params.shopSlug,
        name: params.name,
        afm: params.afm,
        isActive: true,
        fiscalMode: 'NONE',
        defaultFloat: 50,
        defaultRegister: 'REG-01',
        adminPinHash: params.adminPinHash || '1234',
        subscription: {
          plan: 'PRO_TRIAL',
          status: 'ACTIVE',
          startedAt: now.toISOString(),
          expiresAt: expires.toISOString()
        },
        updatedAt: now.toISOString()
      },
      { merge: true }
    );
  }

  /**
   * STEP 2 (Commit): Writes normalized products into /tenants/{targetShopSlug}/products/{cleanBarcode}.
   * Strips undefined values and uses deleteField() when expire is empty so mistaken expiry dates
   * from previous runs are removed cleanly under { merge: true }.
   */
  public async executeMigration(
    items: MigrationPreviewItem[],
    targetShopSlug: string,
    syncToLocalDb = true
  ): Promise<number> {
    if (!items || items.length === 0) return 0;

    const CHUNK_SIZE = 450;
    const products: Product[] = items.map(i => ({
      ...i.normalizedProduct,
      tenantId: targetShopSlug,
      storeId: targetShopSlug,
      _syncStatus: 'synced'
    }));

    for (let i = 0; i < products.length; i += CHUNK_SIZE) {
      const chunk = products.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(this.firestore);

      for (const prod of chunk) {
        const cleanBarcode = String(prod.barcode || prod.id).replace(/\//g, '-').trim();
        const targetRef = doc(this.firestore, 'tenants', targetShopSlug, 'products', cleanBarcode);

        const firestorePayload: Record<string, any> = this.stripUndefined(prod);

        // Explicitly delete old mistaken expire & statusDate fields when the item has no real expiry
        if (!prod.expire) {
          firestorePayload['expire'] = deleteField();
        }
        firestorePayload['statusDate'] = deleteField();

        batch.set(targetRef, firestorePayload, { merge: true });
      }

      await batch.commit();
    }

    if (syncToLocalDb) {
      await marketDb.products.bulkPut(products);
      await this.catalogService.loadInitialCatalog();
    }

    return products.length;
  }

  /**
   * Removes undefined properties so Firestore writeBatch.set() never throws
   * "Unsupported field value: undefined", while preserving Firestore FieldValue sentinels (e.g. deleteField()).
   */
  private stripUndefined<T extends Record<string, any>>(obj: T): Partial<T> {
    const clean: Record<string, any> = {};
    for (const [key, val] of Object.entries(obj)) {
      if (val !== undefined) {
        clean[key] = val;
      }
    }
    return clean as Partial<T>;
  }
}