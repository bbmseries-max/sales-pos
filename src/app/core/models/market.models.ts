import type { CartItem } from './cart.model';
import type { Product, MasterCategory } from './product.model';
import { StoreHardwareSettings } from './store-tenant.model';
export type { Product, Category, MasterCategory } from './product.model';
export type { CartItem, HeldTicket } from './cart.model';
export type { Customer } from './customer.model';
export type { Cashier, CashierShift, ShiftPaymentSummary, CashMovement } from './cashier-shift.model';
export type { SpoilageLog, CashLog, SpoilageReason } from './spoilage.model';
export type { Supplier, PurchaseOrder, PurchaseOrderItem, PurchaseOrderStatus } from './supplier.model';

export type PaymentMethod = 'Cash' | 'Card' | 'Debit' | 'Split';


export interface MarketCompanyProfile {
  name?: string;
  storeName?: string;
  companyTitle?: string;
  afm: string;
  doy?: string;
  address?: string;
  phone?: string;
  postalCode?: string;
  city?: string;
  email?: string;
  hardwareSettings?: StoreHardwareSettings;
}

export type TransactionType = 'SALE' | 'RETURN' | 'DEBT_SETTLEMENT';

export interface TransactionRecord {
  id: string;
  timestamp: string;
  type?: TransactionType;     // Default 'SALE', or 'DEBT_SETTLEMENT' for debt payments
  storeId?: string;
  items: CartItem[];
  subtotal: number;
  taxAmount: number;
  grandTotal: number;
  paymentMethod: PaymentMethod;
  cashier?: string;
  cashierName?: string;
  cashTendered?: number;
  changeDue?: number;
  vatBreakdown?: Record<string | number, { net: number; vat: number; gross: number }>;

  // Customer, Loyalty & Debt
  customerId?: string;
  customerPhone?: string;
  customerName?: string;
  customerCardBarcode?: string;
  pointsEarned?: number;
  pointsRedeemed?: number;
  discountApplied?: number;
  debtPreviousBalance?: number; // Snapshot of debt before this tx
  debtRemainingBalance?: number;// Snapshot of debt after this tx

  // AADE myDATA
  mydataMark?: string;
  mydataUid?: string;
  mydataQrUrl?: string;
  _syncStatus?: 'synced' | 'pending' | 'dirty' | 'offline';
}

export interface GoodsReceiptItem {
  productId: string;
  barcode: string;
  name: string;
  quantityReceived: number;
  unitCost: number;
  retailPrice: number;
  expiryDate?: string;
  lineTotal: number;
}

export type StockAuditReason = 
  | 'INLINE_ADJUSTMENT' 
  | 'MODAL_EDIT' 
  | 'SOFT_DELETE' 
  | 'RESTORE' 
  | 'SPOILAGE' 
  | 'DELIVERY'
  | 'SALE';

export interface StockAuditLog {
  id: string;
  productId: string | number;
  productName: string;
  barcode?: string;
  storeId: string;
  cashierId: string;
  cashierName: string;
  previousQuantity: number;
  newQuantity: number;
  delta: number;
  reason: StockAuditReason;
  timestamp: string;
  _syncStatus?: 'synced' | 'dirty';
}

export interface GoodsReceiptRecord {
  id: string; // e.g. "REC-1772530000000"
  documentTitle: string; // e.g. "ΔΑ #10492 — ΔΕΛΤΑ ΤΡΟΦΙΜΑ Α.Ε."
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  supplierAfm?: string;
  receivedAt: string; // ISO datetime or formatted date
  cashierName: string;
  cashierId?: string;
  totalCost: number;
  totalItemsCount: number;
  notes?: string;
  items: GoodsReceiptItem[];
  storeId?: string;
  _syncStatus?: 'synced' | 'dirty' | 'conflict';
}

export const SUPERMARKET_DEPARTMENTS: MasterCategory[] = [
  { id: 'cat-fruit', name: 'Οπωροπωλείο (Φρούτα & Λαχανικά)', icon: '🍎' },
  { id: 'cat-dairy', name: 'Γαλακτοκομικά, Τυριά & Αλλαντικά', icon: '🧀' },
  { id: 'cat-bakery', name: 'Αρτοποιείο, Μπισκότα & Σνακ', icon: '🍞' },
  { id: 'cat-drinks', name: 'Αναψυκτικά, Νερά & Ποτά', icon: '🥤' },
  { id: 'cat-cleaning', name: 'Καθαριστικά & Χαρτικά', icon: '🧼' },
  { id: 'cat-tobacco', name: 'Καπνικά & Ψιλικά', icon: '🚬' },
  { id: 'cat-pets', name: 'Κατοικίδια & Pet Shop', icon: '🐾' },
  { id: 'cat-pantry', name: 'Παντοπωλείο & Τρόφιμα', icon: '🥫' }
];

/**
 * Normalizes any date input (Firestore Timestamp, DD/MM/YYYY, DD.MM.YYYY, DD-MM-YY, ISO)
 * into strict 'YYYY-MM-DD' without UTC day-shift bugs.
 */
export function normalizeDateToInput(raw: unknown): string | undefined {
  if (!raw) return undefined;

  // Handle Firestore Timestamp objects ({ seconds, nanoseconds } or .toDate())
  if (typeof raw === 'object') {
    const asAny = raw as any;
    if (typeof asAny.toDate === 'function') {
      const d: Date = asAny.toDate();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    if (typeof asAny.seconds === 'number') {
      const d = new Date(asAny.seconds * 1000);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
  }

  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return `${raw.getFullYear()}-${String(raw.getMonth() + 1).padStart(2, '0')}-${String(raw.getDate()).padStart(2, '0')}`;
  }

  const s = String(raw).trim();
  if (!s) return undefined;

  // 1. Already ISO YYYY-MM-DD (or ISO timestamp YYYY-MM-DDTHH:mm:ss...)
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // 2. Greek / European full year: DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY
  const dmyFull = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (dmyFull) {
    const [, d, m, y] = dmyFull;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // 3. Greek / Excel 2-digit year: DD/MM/YY, DD.MM.YY, DD-MM-YY (e.g. 25/01/27 -> 2027-01-25)
  const dmyShort = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2})$/);
  if (dmyShort) {
    const [, d, m, yy] = dmyShort;
    return `20${yy}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // 4. Reject pure numbers / short tokens so V8 never turns "1" or "6" into 2001-01-01 (31/12/2000)
  if (/^\d+$/.test(s) || s.length < 6) {
    return undefined;
  }

  const parsed = new Date(s);
  if (!isNaN(parsed.getTime()) && parsed.getFullYear() >= 2000) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  }

  return undefined;
}

export function mapToIslandVat(standardVat: number): number {
  switch (Math.round(standardVat)) {
    case 24:
      return 17;
    case 13:
      return 9;
    case 6:
      return 4;
    case 0:
      return 0;
    default:
      return standardVat;
  }
}

export function resolveEffectiveVatRate(
  product: Pick<Product, 'vatRate' | 'islandVatRate' | 'excludeFromIslandVat'>,
  applyIslandRate: boolean
): number {
  const baseVat = Number(product.vatRate ?? 13);
  if (!applyIslandRate || product.excludeFromIslandVat) {
    return baseVat;
  }
  if (product.islandVatRate !== undefined && product.islandVatRate !== null) {
    return Number(product.islandVatRate);
  }
  return mapToIslandVat(baseVat);
}

/**
 * Maps effective VAT % to AADE myDATA / ΦΗΜ Bridge vatCategory codes (1..8).
 */
export function getMyDataVatCategory(effectiveVatRate: number): number {
  switch (Math.round(effectiveVatRate)) {
    case 24:
      return 1;
    case 13:
      return 2;
    case 6:
      return 3;
    case 17:
      return 4;
    case 9:
      return 5;
    case 4:
      return 6;
    case 0:
    default:
      return 7;
  }
}