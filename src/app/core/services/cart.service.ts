import { Injectable, computed, inject, signal } from '@angular/core';
import { marketDb } from '../db/market-db';
import { CashierShiftService } from './cashier-shift.service';
import { CartItem, Product, TransactionRecord, resolveEffectiveVatRate } from '../models/market.models';
import { EftTerminalService } from './eft-terminal.service';
import { EscPosPrinterService } from './esc-pos-printer.service';
import { MarketCatalogService } from './market-catalog.service';
import { ScaleBarcodeService } from './scale-barcode.service';
import { MyDataService } from './mydata.service';
import { TenantConfigService } from './tenant-config.service';

@Injectable({ providedIn: 'root' })
export class CartService {
  private catalogService = inject(MarketCatalogService);
  private scaleService = inject(ScaleBarcodeService);
  private printerService = inject(EscPosPrinterService);
  //private eftService = inject(EftTerminalService);
  public cartDiscountPercent = signal<number>(0);
  private shiftService = inject(CashierShiftService);
  private myDataService = inject(MyDataService);
  private tenantConfig = inject(TenantConfigService);
  public priceTier = signal<'RETAIL' | 'WHOLESALE'>('RETAIL');

  // Cart State Signals
  public heldTickets = signal<{ id: string; timestamp: string; items: CartItem[]; note?: string }[]>([]);
  public items = signal<CartItem[]>([]);
  public isRefundMode = signal<boolean>(false);
  public lastProcessedReceipt = signal<TransactionRecord | null>(null);
  public isIslandBuyer = signal<boolean>(false);

  // Computed Totals & Greek VAT Breakdown (Tier-Aware: Retail vs. Wholesale)
  public grandTotal = computed(() => {
    const lineTotal = this.items().reduce((sum, item) => {
      const activeUnit = this.resolveEffectiveUnitPrice(item.product);
      const originalLine = activeUnit * item.quantity;
      const itemDiscPct = item.discountPercent || 0;
      const itemDiscVal = item.discountAmount || (originalLine * (itemDiscPct / 100));
      const effectiveLine = Math.max(0, originalLine - itemDiscVal);

      return sum + (item.isRefund ? -effectiveLine : effectiveLine);
    }, 0);

    const cartDisc = lineTotal * (this.cartDiscountPercent() / 100);
    return Math.max(0, Number((lineTotal - cartDisc).toFixed(2)));
  });

  public netSubtotal = computed(() => {
    const basketRatio = 1 - (this.cartDiscountPercent() / 100);

    return this.items().reduce((sum, item) => {
      const rate = item.product.vatRate ?? 24;
      const divisor = 1 + rate / 100;

      const activeUnit = this.resolveEffectiveUnitPrice(item.product);
      const originalLine = activeUnit * item.quantity;
      const itemDiscPct = item.discountPercent || 0;
      const itemDiscVal = item.discountAmount || (originalLine * (itemDiscPct / 100));
      const effectiveLine = Math.max(0, originalLine - itemDiscVal) * basketRatio;

      const lineNet = effectiveLine / divisor;
      return sum + (item.isRefund ? -lineNet : lineNet);
    }, 0);
  });

  public resolveEffectiveUnitPrice(product: Product): number {
    if (this.priceTier() === 'WHOLESALE' && product.wholesalePrice && product.wholesalePrice > 0) {
      const vatRate = Number(product.vatRate ?? 24);
      return Number((Number(product.wholesalePrice) * (1 + vatRate / 100)).toFixed(4));
    }
    return Number(product.price || 0);
  }

  public isIslandVatActive = computed(() =>
  Boolean(this.tenantConfig.activeShop()?.['isIslandVatRegime'] || this.isIslandBuyer())
);

public getItemVatRate(product: Product): number {
  return resolveEffectiveVatRate(product, this.isIslandVatActive());
}

  public setPriceTier(tier: 'RETAIL' | 'WHOLESALE'): void {
    if (this.priceTier() === tier) return;
    this.priceTier.set(tier);

    this.items.update((list) =>
      list.map((item) => {
        const unitPrice = this.resolveEffectiveUnitPrice(item.product);
        const discount = Number(item.discountPercent || 0);
        const lineTotal = Number((unitPrice * item.quantity * (1 - discount / 100)).toFixed(2));
        return {
          ...item,
          unitPrice,
          lineTotal,
        };
      })
    );
  }

  public setItemDiscount(productId: string | number, discountPercent: number): void {
    this.items.update(curr =>
      curr.map(item =>
        String(item.product.id || item.product.barcode) === String(productId)
          ? { ...item, discountPercent: Math.min(100, Math.max(0, discountPercent)) }
          : item
      )
    );
  }

  public setCartDiscount(percent: number): void {
    this.cartDiscountPercent.set(Math.min(100, Math.max(0, percent)));
  }

  public totalTaxAmount = computed(() => Number((this.grandTotal() - this.netSubtotal()).toFixed(2)));
  public totalItemCount = computed(() => this.items().reduce((sum, i) => sum + (i.product.isWeighted ? 1 : i.quantity), 0));

  // --- CART MUTATIONS ---

  public addItem(product: Product, quantity?: number, forceRefund?: boolean): boolean {
    const isRef = forceRefund !== undefined ? forceRefund : this.isRefundMode();
    const qty = quantity !== undefined ? quantity : (product.isWeighted ? 0.500 : 1);
    const prodId = product.id || product.barcode;
    const availableStock = product.stockQuantity ?? 0;

    if (!isRef && availableStock <= 0) {
      return false;
    }

    let success = true;
    const activeUnitPrice = this.resolveEffectiveUnitPrice(product);

    this.items.update(curr => {
      const idx = curr.findIndex(i => (i.product.id || i.product.barcode) === prodId && !!i.isRefund === !!isRef);
      if (idx > -1) {
        const copy = [...curr];
        const step = quantity !== undefined ? quantity : (product.isWeighted ? 0.100 : 1);
        const proposedQty = parseFloat((copy[idx].quantity + step).toFixed(3));

        if (!isRef && proposedQty > availableStock) {
          success = false;
          return curr;
        }

        const discount = Number(copy[idx].discountPercent || 0);
        const lineTotal = Number((activeUnitPrice * proposedQty * (1 - discount / 100)).toFixed(2));
        copy[idx] = { ...copy[idx], quantity: proposedQty, unitPrice: activeUnitPrice, lineTotal };
        return copy;
      }

      if (!isRef && qty > availableStock) {
        success = false;
        return curr;
      }

      const lineTotal = Number((activeUnitPrice * qty).toFixed(2));
      return [...curr, { product, quantity: qty, unitPrice: activeUnitPrice, lineTotal, isRefund: isRef }];
    });

    return success;
  }

  public clear(): void {
    this.clearCart();
    this.cartDiscountPercent.set(0);
    this.isRefundMode.set(false);
    this.priceTier.set('RETAIL');
    this.isIslandBuyer.set(false);
  }

  public increaseQuantity(productId: string | number, delta = 1): boolean {
    let success = true;

    this.items.update(current =>
      current.map(item => {
        if (String(item.product.id || item.product.barcode) === String(productId)) {
          const availableStock = item.product.stockQuantity ?? 0;
          const proposedQty = Number((item.quantity + delta).toFixed(3));

          if (!item.isRefund && proposedQty > availableStock) {
            success = false;
            return item;
          }

          return { ...item, quantity: proposedQty };
        }
        return item;
      })
    );

    return success;
  }

  public removeItem(productId: string, isRefund = false): void {
    this.items.update(curr => {
      const idx = curr.findIndex(i => (i.product.id || i.product.barcode) === productId && !!i.isRefund === !!isRefund);
      if (idx === -1) return curr;
      const copy = [...curr];
      const step = copy[idx].product.isWeighted ? 0.100 : 1;
      const newQty = parseFloat((copy[idx].quantity - step).toFixed(3));

      if (newQty <= 0 || (copy[idx].product.isWeighted && newQty < 0.05)) {
        return copy.filter((_, i) => i !== idx);
      }
      copy[idx] = { ...copy[idx], quantity: newQty };
      return copy;
    });
  }

  public clearCart(): void {
    this.items.set([]);
    this.isRefundMode.set(false);
  }

  // --- BARCODE SCANNING & SCALE PARSING ---

  public handleBarcodeScan(barcode: string): boolean {
    const clean = barcode.trim();
    if (!clean) return false;

    const scaleParsed = this.scaleService.parse(clean);
    if (scaleParsed.isScaleBarcode) {
      const product = this.catalogService.products().find(p =>
        scaleParsed.lookupBarcodes.some(code => p.barcode === code || p.id === code || p.sku === code)
      );

      if (product) {
        if (scaleParsed.mode === 'weight' && scaleParsed.weightKg) {
          this.addItem(product, scaleParsed.weightKg);
        } else if (scaleParsed.mode === 'price' && scaleParsed.embeddedPrice) {
          const unitPrice = product.price || 1;
          const weight = parseFloat((scaleParsed.embeddedPrice / unitPrice).toFixed(3));
          this.addItem(product, weight);
        }
        return true;
      }
    }

    const product = this.catalogService.products().find(p => p.barcode === clean || p.id === clean || p.sku === clean);
    if (product) {
      this.addItem(product, 1);
      return true;
    }

    return false;
  }

  // --- CHECKOUT & TRANSACTION FINALIZATION ---

  public async checkout(
    paymentMethod: 'Cash' | 'Card' | 'Debit' | 'Split' = 'Cash',
    cashierName = 'Cashier 01',
    cashTendered?: number,
    changeDue?: number
  ): Promise<TransactionRecord> {
    const currentItems = this.items();
    if (!currentItems || currentItems.length === 0) {
      throw new Error('Το καλάθι είναι άδειο');
    }

    const grandTotal = this.grandTotal();
    const taxAmount = this.totalTaxAmount();
    const subtotal = this.netSubtotal();

    // 1. Prepare initial transaction record
    const record: TransactionRecord = {
      id: 'TX-' + Date.now().toString(36).toUpperCase(),
      timestamp: new Date().toISOString(),
      items: [...currentItems],
      subtotal: Number(subtotal.toFixed(2)),
      taxAmount: Number(taxAmount.toFixed(2)),
      grandTotal: Number(grandTotal.toFixed(2)),
      paymentMethod,
      cashier: cashierName,
      cashierName,
      cashTendered: cashTendered ?? grandTotal,
      changeDue: changeDue ?? 0,
      vatBreakdown: this.taxBreakdown(),
      _syncStatus: 'dirty'
    };

    // 2. Safe non-blocking myDATA attempt (if online)
    if (navigator.onLine && this.myDataService?.transmitReceipt) {
      try {
        const activeShop = this.tenantConfig?.activeShop?.() || {};
        const myDataRes = await Promise.race([
          this.myDataService.transmitReceipt(record, {
            name: activeShop.name || 'MARANTH MARKET',
            afm: activeShop.afm || '123456789',
            doy: activeShop.doy || 'DOY',
            address: activeShop.address || ''
          }),
          new Promise<null>((_, reject) => setTimeout(() => reject(new Error('myDATA timeout')), 2500))
        ]);

        if (myDataRes?.success) {
          record.mydataMark = myDataRes.mark;
          record.mydataUid = myDataRes.uid;
          record.mydataQrUrl = myDataRes.qrUrl;
          record._syncStatus = 'synced';
        }
      } catch (err) {
        console.warn('[CHECKOUT] AADE myDATA offline fallback - queued locally:', err);
      }
    }

    // 3. Local Atomic Transaction: Save TX & Deduct Product Stock in Dexie
    await marketDb.transaction('rw', [marketDb.transactions, marketDb.products], async () => {
      await marketDb.transactions.add(record);

      for (const item of currentItems) {
        const prod = item.product || (item as any);
        const targetBarcode = String(prod.barcode || '').trim();
        const targetId = prod.id;
        const qtySold = Number(item.quantity) || 0;

        let dbProd = null;
        if (targetId !== undefined && targetId !== null) {
          dbProd = await marketDb.products.get(targetId);
        }
        if (!dbProd && targetBarcode) {
          dbProd = await marketDb.products.where('barcode').equals(targetBarcode).first();
        }

        if (dbProd) {
          const currentQty = Number(dbProd.stockQuantity ?? dbProd.stock ?? 0);
          const newQty = Number(Math.max(0, currentQty - qtySold).toFixed(3));
          const keyToUpdate = dbProd.id !== undefined ? dbProd.id : dbProd.barcode;

          await marketDb.products.update(keyToUpdate, {
            stockQuantity: newQty,
            stock: newQty,
            updatedAt: new Date().toISOString(),
            _syncStatus: 'dirty'
          });
        }
      }
    });

    // 4. Trigger Hardware Bridge (Thermal Receipt & Drawer Kick)
    this.dispatchHardwareActions(record, paymentMethod);

    // 5. Record to active shift
    try {
      if (this.shiftService?.recordSaleToShift) {
        await this.shiftService.recordSaleToShift(grandTotal, paymentMethod, false);
      }
    } catch (shiftErr) {
      console.warn('[CHECKOUT] Shift recording warning:', shiftErr);
    }

    // 6. Set receipt state and clear basket
    this.lastProcessedReceipt.set(record);
    this.clear();

    // 7. Refresh in-memory catalog in background
    this.catalogService?.loadInitialCatalog?.().catch(e => console.warn('[Catalog Refresh]', e));

    return record;
  }

  private dispatchHardwareActions(record: TransactionRecord, paymentMethod: string): void {
    if (!this.printerService) return;

    const activeShop = this.tenantConfig?.activeShop?.() || {};
    const shouldKickDrawer = paymentMethod === 'Cash' || paymentMethod === 'Split';

    const receiptItems = record.items.map(item => {
      const prod = (item as any).product || item;
      const effectivePrice = Number(item.unitPrice ?? prod.price ?? 0);
      return {
        name: prod.name || 'Προϊόν',
        qty: Number(item.quantity) || 1,
        price: Number(effectivePrice.toFixed(2))
      };
    });

    // Send receipt to bridge
    this.printerService.printReceipt({
      storeName: activeShop.name || 'MARANTH MARKET',
      receiptNumber: record.id,
      date: new Date(record.timestamp).toLocaleString('el-GR'),
      items: receiptItems,
      total: record.grandTotal
    }).subscribe({
      next: () => console.log(`[HARDWARE] Receipt ${record.id} printed successfully.`),
      error: (err: any) => console.warn('[HARDWARE] Printer bridge call skipped/failed:', err)
    });

    // Pulse drawer if paying Cash / Split
    if (shouldKickDrawer && typeof this.printerService.openCashDrawer === 'function') {
      this.printerService.openCashDrawer().subscribe({
        error: (err: any) => console.warn('[HARDWARE] Drawer kick error:', err)
      });
    }
  }

  public addProduct(product: Product, quantity?: number, forceRefund?: boolean): void {
    this.addItem(product, quantity, forceRefund);
  }

  public holdCurrentTicket(note?: string): void {
    const current = this.items();
    if (current.length === 0) return;

    const ticket = {
      id: 'HOLD-' + Date.now().toString(36).toUpperCase(),
      timestamp: new Date().toISOString(),
      items: [...current],
      note: note || `Ticket #${this.heldTickets().length + 1}`
    };

    this.heldTickets.update(list => [...list, ticket]);
    this.clearCart();
  }

  public recallTicket(ticketId: string): void {
    const ticket = this.heldTickets().find(t => t.id === ticketId);
    if (!ticket) return;

    this.items.set([...ticket.items]);
    this.heldTickets.update(list => list.filter(t => t.id !== ticketId));
  }

  public removeHeldTicket(ticketId: string): void {
    this.heldTickets.update(list => list.filter(t => t.id !== ticketId));
  }

  public recallLastTicket(): boolean {
    const tickets = this.heldTickets();
    if (tickets.length === 0) return false;

    const lastTicket = tickets[tickets.length - 1];
    this.items.set([...lastTicket.items]);
    this.heldTickets.set(tickets.slice(0, -1));
    return true;
  }

  public isExpired(product?: Product | null): boolean {
    if (!product?.expire) return false;
    const d = new Date(product.expire);
    return !isNaN(d.getTime()) && d < new Date();
  }

  public taxBreakdown = computed(() => {
    const breakdown: Record<number, { net: number; vat: number; gross: number }> = {
      24: { net: 0, vat: 0, gross: 0 },
      13: { net: 0, vat: 0, gross: 0 },
      6: { net: 0, vat: 0, gross: 0 },
      0: { net: 0, vat: 0, gross: 0 }
    };

    for (const item of this.items()) {
      const rate = (item.product.vatRate !== undefined && item.product.vatRate !== null)
        ? Number(item.product.vatRate)
        : 24;
      const activeUnit = this.resolveEffectiveUnitPrice(item.product);
      const gross = activeUnit * item.quantity;
      const multiplier = item.isRefund ? -1 : 1;
      const signedGross = gross * multiplier;
      const net = signedGross / (1 + rate / 100);
      const vat = signedGross - net;

      if (!breakdown[rate]) {
        breakdown[rate] = { net: 0, vat: 0, gross: 0 };
      }

      breakdown[rate].net += net;
      breakdown[rate].vat += vat;
      breakdown[rate].gross += signedGross;
    }

    return breakdown;
  });

  public updateQuantity(productId: string, newQuantity: number, isRefund = false): void {
    if (newQuantity <= 0) {
      this.removeItem(productId, isRefund);
      return;
    }

    this.items.update(curr => {
      return curr.map(item => {
        if ((item.product.id || item.product.barcode) === productId && !!item.isRefund === !!isRefund) {
          return { ...item, quantity: parseFloat(newQuantity.toFixed(3)) };
        }
        return item;
      });
    });
  }

  public decreaseQuantity(productId: string | number, delta = 1): void {
    this.items.update(current => {
      const target = current.find(item => String(item.product.id || item.product.barcode) === String(productId));
      if (!target) return current;

      const newQty = Number((target.quantity - delta).toFixed(3));
      if (newQty <= 0) {
        return current.filter(item => String(item.product.id || item.product.barcode) !== String(productId));
      }

      return current.map(item =>
        String(item.product.id || item.product.barcode) === String(productId)
          ? { ...item, quantity: newQty }
          : item
      );
    });
  }
}