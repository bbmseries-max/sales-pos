import { Injectable, inject } from '@angular/core';
import { marketDb } from '../db/market-db';
import { Product, normalizeDateToInput } from '../models';import { TenantConfigService } from './tenant-config.service';
import { MarketCatalogService } from './market-catalog.service';

export interface ImportParsedRow {
  barcode: string;
  sku?: string;
  name: string;
  categoryName?: string;
  categoryId?: string;
  price: number;
  wholesalePrice?: number;
  costPrice?: number;
  vatRate: number;
  stockQuantity: number;
  expire?: string;
  shelfLocation?: string;
  isWeighted?: boolean;
  isValid: boolean;
  validationError?: string;
}

interface HeaderIndices {
  barcode: number;
  sku: number;
  name: number;
  category: number;
  price: number;
  wholesale: number;
  cost: number;
  vat: number;
  stock: number;
  expiry: number;
  shelf: number;
  weighted: number;
}

@Injectable({ providedIn: 'root' })
export class CatalogImportService {
  private catalogService = inject(MarketCatalogService);
  public tenantConfig = inject(TenantConfigService);

 /**
   * Generates a UTF-8 BOM semicolon CSV template.
   * - If the active store already has products in Dexie, exports up to `maxRows` real products
   *   (pass Infinity to export the entire store catalog for round-trip Excel editing).
   * - If the store is brand-new (0 products), falls back to 5 Greek supermarket starter rows.
   */
  public async generateSampleCsv(storeId?: string, maxRows = 10): Promise<string> {
    const headers = [
      'Barcode',
      'Name',
      'Category',
      'RetailPrice',
      'WholesalePrice',
      'CostPrice',
      'VAT',
      'Stock',
      'ExpiryDate',
      'ShelfLocation',
      'IsWeighted'
    ];

    const escapeCsv = (val: unknown): string => {
      if (val === undefined || val === null) return '';
      const str = String(val).replace(/\r?\n/g, ' ').trim();
      return str.includes(';') || str.includes('"')
        ? `"${str.replace(/"/g, '""')}"`
        : str;
    };

    const allLocal = await marketDb.products.toArray();
    const activeCode = (storeId || '').trim().toLowerCase();
    const storeProducts = allLocal.filter((p) => {
      if (p.isActive === false) return false;
      if (!activeCode) return true;
      return (p.storeId || 'mar-market').trim().toLowerCase() === activeCode;
    });

    let rows: string[] = [];

    if (storeProducts.length > 0) {
      const slice = Number.isFinite(maxRows)
        ? storeProducts.slice(0, maxRows)
        : storeProducts;

      rows = slice.map((p) =>
        [
          escapeCsv(p.barcode),
          escapeCsv(p.name),
          escapeCsv(p.categoryName || p.categoryId || 'Γενικά Τρόφιμα'),
          (Number(p.price) || 0).toFixed(2),
          p.wholesalePrice && Number(p.wholesalePrice) > 0
            ? Number(p.wholesalePrice).toFixed(2)
            : '',
          (Number(p.costPrice) || 0).toFixed(2),
          Number(p.vatRate ?? 13),
          Number(p.stockQuantity ?? 0),
          escapeCsv(p.expire || ''),
          escapeCsv(p.shelfLocation || ''),
          p.isWeighted ? 1 : 0
        ].join(';')
      );
    } else {
      // Fallback starter rows for a brand-new empty store
      rows = [
        '5201004001010;Φέτα Δωδώνη ΠΟΠ 400g;Γαλακτοκομικά & Ψυγείου;5.80;;4.10;13;25;2026-12-31;A2;0',
        '5201010101010;Γάλα Όλυμπος Επιλεγμένο 1L;Γαλακτοκομικά & Ψυγείου;1.85;;1.30;13;40;2027-01-15;A1;0',
        '5201123456789;Barilla Spaghetti No5 500g;Τρόφιμα Παντοπωλείου;1.45;;0.95;13;60;2027-05-30;B4;0',
        '5201999888777;Μήλα Στάρκιν Αγιάς (Κιλό);Φρούτα & Λαχανικά;2.10;;1.20;13;50;;C1;1',
        '5200000000123;Coca-Cola Regular 330ml;Αναψυκτικά & Ποτά;0.90;;0.55;24;120;2027-01-01;D3;0'
      ];
    }

    // Prepend UTF-8 BOM (\uFEFF) so Greek characters open cleanly in Microsoft Excel
    return '\uFEFF' + [headers.join(';'), ...rows].join('\r\n');
  }

   public parseCsvText(rawText: string): ImportParsedRow[] {
    const cleanText = rawText.replace(/^\uFEFF/, '').trim();
    if (!cleanText) return [];

    // Reject binary .xlsx/.xls ZIP payloads with a clear message instead of garbled parsing
    if (cleanText.startsWith('PK\x03\x04')) {
      return [
        {
          barcode: '',
          name: 'Αρχείο Excel (.xlsx) — Αποθηκεύστε το ως CSV (UTF-8 ή Windows-1253)',
          price: 0,
          vatRate: 24,
          stockQuantity: 0,
          isValid: false,
          validationError: 'Το αρχείο είναι .xlsx. Κάντε "Αποθήκευση ως -> CSV" στο Excel.'
        }
      ];
    }

    const lines = cleanText
      .split(/\r?\n/)
      .map(l => this.unwrapExcelOuterQuotes(l.trim()))
      .filter(l => l.length > 0);

    if (lines.length === 0) return [];

    const delimiter = this.detectDelimiter(lines.slice(0, 5));

    const stripAccents = (s: string) =>
      s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

    const firstCols = this.parseLine(lines[0], delimiter);
    const normalizedFirstLine = stripAccents(lines[0]);
    const hasHeader =
      firstCols.length > 1 &&
      /barcode|ean|sku|κωδικ|name|ονομα|περιγραφ|τιμη|price|retail|category|κατηγορ/.test(
        normalizedFirstLine
      );

    let colIndex: HeaderIndices;
    let dataLines: string[];

    if (hasHeader) {
      const headers = firstCols.map(h => stripAccents(h.trim()));
      colIndex = this.mapHeaderIndices(headers);
      dataLines = lines.slice(1);
    } else {
      colIndex = {
        barcode: 0,
        sku: -1,
        name: 1,
        category: 2,
        price: 3,
        wholesale: 4,
        cost: 5,
        vat: 6,
        stock: 7,
        expiry: 8,
        shelf: 9,
        weighted: 10
      };
      dataLines = lines;
    }

    const parsedRows: ImportParsedRow[] = [];

    for (let i = 0; i < dataLines.length; i++) {
      const cols = this.parseLine(dataLines[i], delimiter);
      if (cols.length === 0 || (cols.length === 1 && !cols[0].trim())) continue;

      const rawBarcode = this.getCol(cols, colIndex.barcode).replace(/\s+/g, '').trim();
      const rawSku = this.getCol(cols, colIndex.sku).replace(/\s+/g, '').trim();
      const barcode = rawBarcode || rawSku;
      const sku = rawSku || barcode;
      const name = this.getCol(cols, colIndex.name).trim();

      if (!barcode && !name) {
        continue;
      }

      const rawCategory = this.getCol(cols, colIndex.category).trim();
      const rawVat = this.getCol(cols, colIndex.vat).trim();

      const inferred = this.catalogService.inferDepartmentAndVat(
        rawCategory || name,
        rawVat !== '' ? this.normalizeVatSafe(rawVat, 13) : null
      );

      const price = this.parseNumberSafe(this.getCol(cols, colIndex.price), 0);

      const rawWholesaleStr = this.getCol(cols, colIndex.wholesale).trim();
      const parsedWholesale = rawWholesaleStr ? this.parseNumberSafe(rawWholesaleStr, 0) : 0;
      const wholesalePrice = parsedWholesale > 0 ? Number(parsedWholesale.toFixed(2)) : undefined;

      const rawCostStr = this.getCol(cols, colIndex.cost).trim();
      const costPrice = rawCostStr
        ? this.parseNumberSafe(rawCostStr, 0)
        : Number((price * 0.7).toFixed(2));

      const stockQuantity = this.parseNumberSafe(this.getCol(cols, colIndex.stock), 10);
      const expire = this.parseExpiryCell(this.getCol(cols, colIndex.expiry));
      const shelfLocation = this.getCol(cols, colIndex.shelf).trim();
      const rawWeighted = this.getCol(cols, colIndex.weighted).trim().toLowerCase();
      const isWeighted =
        rawWeighted === '1' ||
        rawWeighted === 'true' ||
        rawWeighted === 'yes' ||
        rawWeighted === 'ναι' ||
        /^2[89]\d{11}$/.test(barcode);

      let isValid = true;
      let validationError = '';

      if (!name) {
        isValid = false;
        validationError = 'Λείπει το Όνομα Προϊόντος';
      } else if (!barcode) {
        isValid = false;
        validationError = 'Λείπει το Barcode / EAN';
      }

      parsedRows.push({
        barcode,
        sku,
        name,
        categoryId: inferred.categoryId,
        categoryName: inferred.categoryName,
        price: Number(price.toFixed(2)),
        wholesalePrice,
        costPrice: Number(costPrice.toFixed(2)),
        vatRate: inferred.vatRate,
        stockQuantity,
        expire,
        shelfLocation: shelfLocation || undefined,
        isWeighted,
        isValid,
        validationError: validationError || undefined
      });
    }

    return parsedRows;
  }

  private detectDelimiter(sampleLines: string[]): string {
    const candidates = [';', ',', '\t', '|'];
    const scores: Record<string, number> = { ';': 0, ',': 0, '\t': 0, '|': 0 };

    for (const line of sampleLines) {
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (!inQuotes && scores[ch] !== undefined) {
          scores[ch]++;
        }
      }
    }

    let best = ';';
    let bestScore = -1;
    for (const c of candidates) {
      if (scores[c] > bestScore) {
        bestScore = scores[c];
        best = c;
      }
    }
    return bestScore > 0 ? best : ';';
  }

  /**
   * Unwraps lines where Excel wrapped the entire CSV row in outer double quotes:
   * e.g. `"5206677889900,SKU-013,Σακούλα,...,""0,09"",""0,03"",24..."`
   */
  private unwrapExcelOuterQuotes(rawLine: string): string {
    const line = rawLine.trim();
    
    if (line.length < 2 || !line.startsWith('"') || !line.endsWith('"')) {
      return line;
    }

    // Walk quotes: if the quote at index 0 stays open until the very last char,
    // Excel wrapped the entire row as a single quoted string.
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') {
        if (inQuotes && line[i + 1] === '"') {
          i++; // skip escaped ""
        } else {
          inQuotes = !inQuotes;
          if (!inQuotes && i < line.length - 1) {
            // Quote closed mid-line -> normal multi-column CSV row
            return line;
          }
        }
      }
    }

    return line.slice(1, -1).replace(/""/g, '"').trim();
  }

  public async commitImport(
    rows: ImportParsedRow[], 
    mode: 'UPSERT' | 'REPLACE' = 'UPSERT'
  ): Promise<{ added: number; updated: number }> {
    const validRows = rows.filter(r => r.isValid);
    if (validRows.length === 0) return { added: 0, updated: 0 };

    // 1. Get the current active store code
    const currentStoreCode = this.tenantConfig.activeShop().code || 'mar-market';

    // 2. If REPLACE, only clear products belonging to THIS store
    if (mode === 'REPLACE') {
      const storeProdKeys = await marketDb.products
        .filter(p => (p.storeId || 'mar-market') === currentStoreCode)
        .primaryKeys();
      await marketDb.products.bulkDelete(storeProdKeys as string[]);
    }

    // 3. Match existing barcodes ONLY within the active store
    const allProducts = await marketDb.products.toArray();
    const storeProducts = allProducts.filter(p => (p.storeId || 'mar-market') === currentStoreCode);

    const barcodeMap = new Map<string, Product>();
    storeProducts.forEach(p => {
      if (p.barcode) barcodeMap.set(p.barcode, p);
    });

    let added = 0;
    let updated = 0;
    const productsToPut: Product[] = [];

    // Deduplicate rows within the same CSV (last row wins)
    const dedupedByBarcode = new Map<string, ImportParsedRow>();
    for (const row of validRows) {
      dedupedByBarcode.set(row.barcode, row);
    }

    for (const row of dedupedByBarcode.values()) {
      const existing = barcodeMap.get(row.barcode);

      if (existing && mode === 'UPSERT') {
        const updatedProd: Product = {
          ...existing,
          name: row.name,
          categoryId: row.categoryId || existing.categoryId,
          categoryName: row.categoryName || existing.categoryName,
          price: row.price,
          costPrice: row.costPrice ?? existing.costPrice,
          purchasePrice: row.costPrice ?? existing.purchasePrice,
          vatRate: row.vatRate,
          stockQuantity: row.stockQuantity,
          stock: row.stockQuantity,
          wholesalePrice: row.wholesalePrice ?? existing.wholesalePrice,
          expire: normalizeDateToInput(row.expire) || existing.expire,
          shelfLocation: row.shelfLocation || existing.shelfLocation,
          isWeighted: row.isWeighted ?? existing.isWeighted,
          storeId: currentStoreCode,
          updatedAt: new Date().toISOString(),
          _syncStatus: 'dirty'
        };
        productsToPut.push(updatedProd);
        updated++;
      } else {
        const newProd: Product = {
          id: `PROD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          barcode: row.barcode,
          sku: row.sku || row.barcode,
          name: row.name,
          categoryId: row.categoryId || 'cat-pantry',
          categoryName: row.categoryName || 'Παντοπωλείο & Τρόφιμα',
          price: row.price,
          costPrice: row.costPrice,
          purchasePrice: row.costPrice,
          vatRate: row.vatRate,
          stockQuantity: row.stockQuantity,
          stock: row.stockQuantity,
          wholesalePrice: row.wholesalePrice,
          expire: normalizeDateToInput(row.expire),
          shelfLocation: row.shelfLocation,
          isWeighted: row.isWeighted || false,
          storeId: currentStoreCode,
          isActive: true,
          isPinned: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          _syncStatus: 'dirty'
        };
        productsToPut.push(newProd);
        barcodeMap.set(row.barcode, newProd);
        added++;
      }
    }

    await marketDb.products.bulkPut(productsToPut);
    await this.catalogService.loadInitialCatalog();

    // Push imported catalog to Firestore /tenants/{shopCode}/products in background
    this.catalogService.batchSyncProductsToCloud(productsToPut).catch(err => {
      console.warn('[CatalogImport] Cloud batch sync queued for retry:', err);
    });

    return { added, updated };
  }

  private parseExpiryCell(raw: string): string | undefined {
    const s = (raw || '').trim();
    if (!s) return undefined;

    // 1. DD/MM/YYYY, DD-MM-YYYY, or DD.MM.YYYY
    const dmyFull = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    if (dmyFull) {
      return `${dmyFull[3]}-${dmyFull[2].padStart(2, '0')}-${dmyFull[1].padStart(2, '0')}`;
    }

    // 2. Excel 2-digit year DD/MM/YY or DD.MM.YY (assumes 20xx)
    const dmyShort = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2})$/);
    if (dmyShort) {
      return `20${dmyShort[3]}-${dmyShort[2].padStart(2, '0')}-${dmyShort[1].padStart(2, '0')}`;
    }

    // 3. Fallback to shared ISO / Timestamp normalizer
    return normalizeDateToInput(s);
  }

  private mapHeaderIndices(headers: string[]): HeaderIndices {
    // If the header failed to split into multiple columns, return -1 for all fields
    if (headers.length <= 1) {
      return {
        barcode: -1,
        sku: -1,
        name: -1,
        category: -1,
        price: -1,
        wholesale: -1,
        cost: -1,
        vat: -1,
        stock: -1,
        expiry: -1,
        shelf: -1,
        weighted: -1
      };
    }

    const cleaned = headers.map(h => h.replace(/[^a-zα-ω0-9]/g, ''));
    const claimed = new Set<number>();

    const findIdx = (aliases: string[]): number => {
      const exact = cleaned.findIndex((h, idx) => !claimed.has(idx) && aliases.includes(h));
      if (exact >= 0) {
        claimed.add(exact);
        return exact;
      }
      const partial = cleaned.findIndex(
        (h, idx) =>
          !claimed.has(idx) &&
          h.length <= 28 &&
          aliases.some(a => a.length >= 4 && h.includes(a))
      );
      if (partial >= 0) {
        claimed.add(partial);
        return partial;
      }
      return -1;
    };

    return {
      barcode: findIdx(['barcode', 'ean', 'gtin', 'κωδικοςbarcode']),
      sku: findIdx(['sku', 'κωδικος', 'code', 'κωδικοςειδους']),
      name: findIdx(['name', 'title', 'περιγραφη', 'ονομα', 'ονομασια', 'ειδος', 'item']),
      category: findIdx(['category', 'κατηγορια', 'group', 'τμημα', 'ομαδα']),
      price: findIdx(['retailprice', 'price', 'λιανικη', 'τιμη', 'τιμηλιανικης']),
      wholesale: findIdx(['wholesaleprice', 'wholesale', 'χονδρικη', 'τιμηχονδρικης']),
      cost: findIdx(['costprice', 'cost', 'purchaseprice', 'κοστος', 'τιμηαγορας', 'αγορα']),
      vat: findIdx(['vat', 'vatrate', 'φπα', 'tax', 'συντελεστης', 'συντελεστηςφπα']),
      stock: findIdx(['stock', 'stockquantity', 'αποθεμα', 'ποσοτητα', 'qty', 'quantity', 'υπολοιπο']),
      expiry: findIdx(['expiry', 'expirydate', 'expire', 'ληξη', 'ημερομηνιαληξης', 'ημληξης']),
      shelf: findIdx(['shelf', 'shelflocation', 'ραφι', 'θεση', 'location']),
      weighted: findIdx(['weighted', 'isweighted', 'ζυγιζομενο', 'scale', 'κιλο', 'kg'])
    };
  }

  private getCol(cols: string[], index: number): string {
    return index >= 0 && index < cols.length ? cols[index] : '';
  }

  private parseLine(line: string, delimiter: string): string[] {
    const values: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === delimiter && !inQuotes) {
        values.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    values.push(current.trim());
    return values;
  }

  private parseNumberSafe(raw: string | undefined, fallback = 0): number {
    if (!raw) return fallback;
    let cleaned = raw.replace(/[€$%\s]/g, '').trim();
    if (!cleaned) return fallback;

    // European format with both thousand dot and decimal comma (e.g., "1.250,50" -> "1250.50")
    if (cleaned.includes('.') && cleaned.includes(',')) {
      if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
        cleaned = cleaned.replace(/\./g, '').replace(',', '.');
      } else {
        // US format with thousand comma and decimal dot (e.g., "1,250.50" -> "1250.50")
        cleaned = cleaned.replace(/,/g, '');
      }
    } else if (cleaned.includes(',')) {
      cleaned = cleaned.replace(',', '.');
    }

    const num = Number(cleaned);
    return Number.isFinite(num) ? num : fallback;
  }

  private normalizeVatSafe(raw: string, fallbackVat: number): number {
    if (!raw || !raw.trim()) return fallbackVat;
    const num = this.parseNumberSafe(raw, fallbackVat);
    if (num > 1 && num < 2) return Math.round((num - 1) * 100); // 1.13 -> 13
    if (num > 0 && num < 1) return Math.round(num * 100);        // 0.13 -> 13
    const rounded = Math.round(num);
    return [0, 4, 6, 9, 13, 17, 24].includes(rounded) ? rounded : fallbackVat; 
   }      
}