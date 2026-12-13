import { 
  Component, 
  inject, 
  signal, 
  computed, 
  OnInit, 
  OnDestroy,
  AfterViewInit, 
  ViewChild, 
  ElementRef, 
  HostListener 
} from '@angular/core';
import { FiscalSyncService } from '../../core/services/fiscal-sync.service';
import { EftTerminalService } from '../../core/services/eft-terminal.service';
import { ReceiptPrinterService } from '../../core/services/receipt-printer.service';
import { FiscalTransaction } from '../../core/models/fiscal.model';
import { PosCustomerHubModalComponent, DebitRepaymentEvent } from './components/pos-customer-hub-modal/pos-customer-hub-modal.component';
import { PosExpiredModalComponent, ExpiredResolutionEvent } from './components/pos-expired-modal/pos-expired-modal.component';
import { PosOutOfStockModalComponent } from './components/pos-out-of-stock-modal/pos-out-of-stock-modal.component';
import { PosMydataModalComponent } from './components/pos-mydata-modal/pos-mydata-modal.component';
import { PosWeightModalComponent } from './components/pos-weight-modal/pos-weight-modal.component';
import { PosDiscountModalComponent } from './components/pos-discount-modal/pos-discount-modal.component';
import { PaymentCompletionEvent } from './components/pos-payment-modal/pos-payment-modal/pos-payment-modal.component';
import { PosPaymentModalComponent } from './components/pos-payment-modal/pos-payment-modal/pos-payment-modal.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

// Standalone Modals
import { PosLockScreenComponent } from './components/pos-lock-screen.component';
import { PosDenominationModalComponent } from './components/pos-denomination-modal.component';
import { PosShiftHandoverModalComponent } from './components/pos-shift-handover-modal.component';
import { PosCustomerModalComponent } from './components/pos-customer-modal.component';
// import { CashLogEvent } from './components/pos-cash-drawer-modal.component';
import { 
  PosQuickRegisterModalComponent, 
  QuickRegisterConfirmEvent 
} from './components/quick-register-modal.component';
import { PosPriceCheckModalComponent } from './components/pos-price-check-modal.component';
//import { PosStoreSwitcherModalComponent } from './components/pos-store-switcher-modal.component';
//import { NewStoreModalComponent } from '../../shared/new-store-modal.component';
import { PosCashDrawerModalComponent, CashLogEvent } from './components/pos-cash-drawer-modal.component';
// Services
import { StorageQuotaService } from '../../core/services/storage-quota.service';
import { CashierShiftService } from '../../core/services/cashier-shift.service';
import { MarketCatalogService, ExternalProductMatch } from '../../core/services/market-catalog.service';
import { CartService } from '../../core/services/cart.service';
import { SyncService } from '../../core/services/sync.service';
import { PosEmployeeModalComponent } from './components/pos-employee-modal/pos-employee-modal.component';
import { PosNewShiftModalComponent, StartShiftPayload } from './components/pos-new-shift-modal/pos-new-shift-modal.component';
import { ScaleBarcodeService } from '../../core/services/scale-barcode.service';
import { MyDataService } from '../../core/services/mydata.service';
import { CustomerLoyaltyService } from '../../core/services/customer-loyalty.service';
import { BarcodeScannerService } from '../../core/services/barcode-scanner.service';
import { TenantConfigService } from '../../core/services/tenant-config.service';
import { marketDb } from '../../core/db/market-db';
import { BridgeService } from '../../core/services/bridge.service';

import { 
  Product, 
  TransactionRecord, 
  MarketCompanyProfile, 
  Customer,
  Cashier,
  CartItem,
  CashierRole, ShiftPaymentSummary
} from '../../core/models';



export type UiPaymentMethod = 'CASH' | 'CARD' | 'DEBIT' | 'SPLIT';
export type DbPaymentMethod = 'Cash' | 'Card' | 'Debit' | 'Split';

@Component({
  selector: 'app-pos',
  standalone: true,
  host: {
    'class': 'block w-full h-full min-h-0 min-w-0 overflow-hidden'
  },
  imports: [
    CommonModule, 
    PosCustomerHubModalComponent,
    PosPaymentModalComponent,
    FormsModule,
    PosEmployeeModalComponent,
    PosNewShiftModalComponent,
    PosExpiredModalComponent,
    PosOutOfStockModalComponent,
    PosMydataModalComponent,
    PosCashDrawerModalComponent,
    PosQuickRegisterModalComponent,
    PosPriceCheckModalComponent,
    PosCustomerModalComponent,
    PosLockScreenComponent,
    PosShiftHandoverModalComponent,
    PosDenominationModalComponent,
    PosWeightModalComponent,
    PosDiscountModalComponent,
    RouterLink
  ],
  templateUrl: './pos.component.html'
})
export class PosComponent implements OnInit, AfterViewInit, OnDestroy {
  
  @ViewChild('barcodeInput') barcodeInputRef!: ElementRef<HTMLInputElement>;

  // 1. Dependency Injections (Hoisted to top for safe signal initialization)
  public tenantConfig = inject(TenantConfigService);
  public shiftService = inject(CashierShiftService);
  public bridge = inject(BridgeService);
  public catalogService = inject(MarketCatalogService);
  public cart = inject(CartService);
  public scanner = inject(BarcodeScannerService);
  public scaleService = inject(ScaleBarcodeService);
  public myDataService = inject(MyDataService);
  public loyaltyService = inject(CustomerLoyaltyService);
  public syncService = inject(SyncService);
  private storageQuotaService = inject(StorageQuotaService);
  private router = inject(Router);
  public fiscalSync = inject(FiscalSyncService);
  public eftTerminal = inject(EftTerminalService);
  public receiptPrinter = inject(ReceiptPrinterService);

  // 2. Dynamic Shift & Initialization Signals
  public showNewShiftModal = signal<boolean>(false);
  public nextShiftCashierPin = signal<string>('');
  public nextShiftFloat = signal<number>(this.tenantConfig.activeShop()?.defaultFloat ?? 50);
  public openingFloatInput = signal<number>(this.tenantConfig.activeShop()?.defaultFloat ?? 50);
  public nextShiftError = signal<string>(''); 
  public selectedShiftCashierId = signal<string>('');
  public isStartingShift = signal<boolean>(false);

  // 3. UI Keypad & Lock State
  public pinInput = signal<string>('');
  public pinError = signal<string>('');
  public isCompletingSale = signal<boolean>(false);

  // 4. Drawer & Cash Management
  public cashMovementAmount = signal<number>(0);
  public cashMovementReason = signal<string>('Προσθήκη Μαγιάς / Εισαγωγή');
  public showDenominationModal = signal<boolean>(false);
  public cashLogType = signal<'IN' | 'OUT' | 'FLOAT' | 'DROP'>('IN');
  public cashLogAmount = signal<number>(50.0);
  public cashLogReason = signal<string>('');
  public countedClosingCash = signal<number>(0);

  // Mobile Responsive Workspace Tabs & Tools Drawer
  public mobileActiveTab = signal<'SCAN' | 'CART'>('SCAN');
  public showMobileToolsMenu = signal<boolean>(false);

  // Picker State
  public showInvoiceBridgeModal = signal<boolean>(false);
  public selectedBridgeDocType = signal<'1.1' | '9.3' | '10.1'>('1.1');
  public selectedBridgeMovePurpose = signal<number>(1); // 1 = Πώληση, 5 = Επιστροφή, 8 = Ενδοδιακίνηση

  // 5. Employee Management Form
  public showEmployeeModal = signal<boolean>(false);
  public isSavingEmployee = signal<boolean>(false);
  public employeeForm: {
    name: string;
    pin: string;
    role: CashierRole;
    storeId: string;
  } = {
    name: '',
    pin: '',
    role: 'CASHIER',
    storeId: ''
  };

  // 6. Search & Hardware Barcode State
  public searchQuery = signal<string>('');
  public searchResults = signal<Product[]>([]);
  public pinnedProducts = signal<Product[]>([]);
  public isBarcodeProcessing = signal<boolean>(false);
  public scanFeedback = signal<string | null>(null);

  // 7. Modals Visibility
  public showCashDrawerModal = signal<boolean>(false);
  public showCustomerModal = signal<boolean>(false);
  public showPaymentModal = signal<boolean>(false);
  public showPriceCheckModal = signal<boolean>(false);
  public showShiftHandoverModal = signal<boolean>(false);
  public showQuickRegisterModal = signal<boolean>(false);
  public showWeightModal = signal<boolean>(false);
  public showMyDataConfig = signal<boolean>(false);
  public showOutOfStockModal = signal<boolean>(false);
  public showDiscountModal = signal<boolean>(false);

  // 8. Transient Action States
  public discoveredExternalProduct = signal<ExternalProductMatch | null>(null);
  public priceCheckInput = signal<string>('');
  public priceCheckResult = signal<Product | null>(null);
  public customerSearchResults = signal<Customer[]>([]);
  public activeWeightedProduct = signal<Product | null>(null);
  public inputWeightKg = signal<number>(1.0);
  public outOfStockProduct = signal<Product | null>(null);
  public selectedDiscountItem = signal<CartItem | null>(null);
  public discountScope = signal<'ITEM' | 'CART'>('CART');
  public customDiscountInput = signal<number>(10);

  // 9. Payment State
  public paymentMethod = signal<UiPaymentMethod>('CASH');
  public cardAmount = signal<number>(0);
  public cashTendered = signal<number>(0);
  public isCardProcessing = signal<boolean>(false);
  public cardTxSuccess = signal<boolean>(false);
  public pointsToRedeem = signal<number>(0);
  public splitCardAmount = signal<number>(0);
  public cartTotal = computed(() => Number(this.cart.grandTotal() || 0));

  // Payment Mode & Selected Customer for "Βερεσέ"
  public selectedCustomerId = signal<string | null>(null);
  public customers = signal<Customer[]>([]);
  public showExpiredModal = signal<boolean>(false);
  public showCustomerHubModal = signal<boolean>(false);
  public activeCustomer = signal<Customer | null>(null);
  private autoPrintAfterCustomerSelect = signal<boolean>(false);
  public pendingExpiredProduct = signal<Product | null>(null);

  private pendingHandoverId: string | null = null;
  private handoverAckChannel: BroadcastChannel | null = null;
  private handoverAckMessageListener: ((event: MessageEvent) => void) | null = null;

  // Mapping to DB
  public mapToDbPaymentMethod(uiMethod: UiPaymentMethod): DbPaymentMethod {
  switch (uiMethod) {
    case 'CASH': return 'Cash';
    case 'CARD': return 'Card';
    case 'SPLIT': return 'Split';
    case 'DEBIT': return 'Debit';
    default: return 'Cash';
   }
  }

public handleDebitRepaymentCompleted(event: DebitRepaymentEvent): void {
  this.flashFeedback(
    `✔ Είσπραξη €${event.amountPaid.toFixed(2)} (${event.customer.name}) - Νέο Υπόλοιπο: €${event.remainingDebt.toFixed(2)}`,
    'success'
  );
  this.focusBarcodeInput();
}

  public handleExpiredProductResolution(event: ExpiredResolutionEvent): void {
  this.showExpiredModal.set(false);
  const prod = event.product;

  if (event.action === 'UPDATE_DATE_AND_ADD' && event.newExpiryDate) {
    // 1. Update in memory and Dexie DB
    prod.expire = event.newExpiryDate;
    if (prod.id) {
      marketDb.products.update(prod.id, { expire: event.newExpiryDate }).catch(err => {
        console.warn('[DB Error updating expiry date]:', err);
      });
    }
    this.flashFeedback(`✔ Ενημερώθηκε νέα λήξη (${new Date(event.newExpiryDate).toLocaleDateString('el-GR')})`, 'success');
  }

  this.pendingExpiredProduct.set(null);

  // 2. Add to cart
  if (prod.isWeighted) {
    this.promptWeight(prod);
  } else {
    this.cart.addItem(prod, 1);
    this.flashFeedback('✔ ' + prod.name, 'success');
  }
  this.focusBarcodeInput();
}

  public async handleStartShiftModalSubmit(payload: StartShiftPayload): Promise<void> {
  this.selectedShiftCashierId.set(payload.cashierId);
  this.nextShiftCashierPin.set(payload.pin);
  this.nextShiftFloat.set(payload.openingFloat);
  await this.confirmStartNewShift();
}
  
// public selectedCustomerId = signal<string | null>(null);
public customerInputName = signal<string>('');
public isCreatingCustomer = signal<boolean>(false);

// Load existing customers from Dexie
public async loadCustomers(): Promise<void> {
  if (!marketDb.customers) return;
  const list = await marketDb.customers.toArray();
  this.customers.set(list || []);
}

// Quick Inline Create Customer
public async createCustomerOnTheFly(): Promise<void> {
  const rawName = this.customerInputName().trim();
  if (!rawName) return;

  this.isCreatingCustomer.set(true);
  try {
    const now = new Date().toISOString();
    const newCustomer: Customer = {
      id: `CUST-${Date.now().toString(36).toUpperCase()}`,
      name: rawName,
      phone: '',
      loyaltyPoints: 0,
      totalSpent: 0,
      totalVisits: 0,
      lastVisit: now,
      currentDebt: 0,
      createdAt: now
    };

    await marketDb.customers.add(newCustomer);
    await this.loadCustomers();
    this.selectedCustomerId.set(newCustomer.id);
  } finally {
    this.isCreatingCustomer.set(false);
  }
}

public async handlePaymentComplete(event: PaymentCompletionEvent): Promise<void> {
  if (this.isCompletingSale()) return;
  this.isCompletingSale.set(true);

  const mappedMethod: DbPaymentMethod = 
    event.method === 'CARD' ? 'Card' : 
    event.method === 'SPLIT' ? 'Split' : 
    event.method === 'DEBIT' ? 'Debit' : 'Cash';

  const cashierName = this.shiftService.currentCashier()?.name || 
    `Ταμίας [${this.tenantConfig.activeShop()?.code || 'REG'}]`;

  try {
    // If a new customer name was entered on-the-fly for debit:
    let targetCustomerId = event.customerId;
    if (event.method === 'DEBIT' && !targetCustomerId && event.newCustomerName) {
      const now = new Date().toISOString();
      const newCust: Customer = {
        id: `CUST-${Date.now().toString(36).toUpperCase()}`,
        name: event.newCustomerName,
        phone: '',
        loyaltyPoints: 0,
        totalSpent: 0,
        totalVisits: 0,
        lastVisit: now,
        currentDebt: 0,
        createdAt: now
      };
      await marketDb.customers.add(newCust);
      await this.loadCustomers();
      targetCustomerId = newCust.id;
    }

    const activeShop = this.tenantConfig.activeShop();
    const fiscalMode = activeShop?.fiscalMode || 'NONE';

    // Under AADE A.1155:
    // - In 'PROVIDER' (ΥΠΑΗΕΣ) mode, charge EFT-POS terminal BEFORE closing the sale.
    // - In 'FHM' mode, the physical ΦΗΜ triggers its paired EFT-POS terminal during fiscalization.
    let eftAuthCode: string | undefined;
    let eftRrn: string | undefined;

    if (fiscalMode === 'PROVIDER' && (event.method === 'CARD' || event.method === 'SPLIT')) {
      const total = Number(this.cart.grandTotal() || 0);
      const explicitCard = Number(event.splitDetails?.card ?? 0);
      const explicitCash = Number(event.splitDetails?.cash ?? event.cashTendered ?? 0);

      const chargeAmount =
        event.method === 'SPLIT'
          ? explicitCard > 0
            ? explicitCard
            : Math.max(0, Number((total - explicitCash).toFixed(2)))
          : total;

      if (chargeAmount > 0) {
        const eftRes = await this.eftTerminal.chargeCard({
          amount: chargeAmount,
          txnId: `POS-${Date.now()}`,
        });
        if (!eftRes.success) {
          this.flashFeedback(`⛔ Απόρριψη Κάρτας: ${eftRes.errorMessage || 'Αποτυχία EFT-POS'}`, 'error');
          this.isCompletingSale.set(false);
          return;
        }
        eftAuthCode = eftRes.authCode;
        eftRrn = eftRes.terminalRrn;
      }
    }

    // 1. Checkout Cart
    const tx = await this.cart.checkout(
      mappedMethod,
      cashierName,
      event.cashTendered,
      event.changeDue
    );
    (tx as any).authCode = eftAuthCode; (tx as any).terminalRrn = eftRrn;
    if (event.method === 'SPLIT') {
      const total = Number(tx.grandTotal) || 0;
      const cashPart = Number(event.splitDetails?.cash ?? event.cashTendered ?? 0);
      const cardPart = Number(
        event.splitDetails?.card ?? Math.max(0, Number((total - cashPart).toFixed(2)))
      );
      (tx as any).splitDetails = { cash: cashPart, card: cardPart };
    }

    // 2. Record to Shift
    const total = Number(tx.grandTotal) || 0;
    await this.shiftService.recordSaleToShift(
      total,
      mappedMethod,
      false,
      event.splitDetails
    );

    // 3. Update Debit balance if DEBIT
    if (event.method === 'DEBIT' && targetCustomerId) {
      const customer = await marketDb.customers.get(targetCustomerId);
      if (customer) {
        const newDebt = parseFloat(((Number(customer.currentDebt) || 0) + total).toFixed(2));
        await marketDb.customers.update(targetCustomerId, { currentDebt: newDebt });
        await this.loadCustomers();
      }
    }

    this.showPaymentModal.set(false);
    await this.handleFiscalPostProcessing(tx);
    this.flashFeedback('✔ Η πώληση ολοκληρώθηκε!', 'success');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Sale Error]', msg);
    this.flashFeedback('⛔ Σφάλμα: ' + msg, 'error');
  } finally {
    this.isCompletingSale.set(false);
    this.focusBarcodeInput?.();
  }
}

// OLD Code Cash remainder is automatically computed from the total
public splitCashAmount = computed(() => {
  const total = Number(this.cartTotal() || 0);
  const card = Number(this.splitCardAmount() || 0);
  const diff = total - card;
  return diff > 0 ? parseFloat(diff.toFixed(2)) : 0;
});

// Helper for cashier entering card amount
public onCardSplitInput(val: any): void {
  const total = Number(this.cartTotal() || 0);
  const entered = parseFloat(val) || 0;
  // Prevent card portion from exceeding grand total
  this.splitCardAmount.set(Math.min(Math.max(0, entered), total));
}

// --- Split Payment Calculation Helpers ---
  public setSplitExactCard(amount: number): void {
    const total = this.cartTotal();
    const valid = Math.min(Math.max(0, Number(amount) || 0), total);
    this.cardAmount.set(parseFloat(valid.toFixed(2)));
  }

  public setSplitExactCash(amount: number): void {
    const total = this.cartTotal();
    const validCash = Math.min(Math.max(0, Number(amount) || 0), total);
    // Whatever is paid in cash, the card receives the exact remainder:
    this.cardAmount.set(parseFloat((total - validCash).toFixed(2)));
  }

  public splitHalf(): void {
    const half = parseFloat((this.cartTotal() / 2).toFixed(2));
    this.cardAmount.set(half);
  }

// Quick 50/50 split helper button
public splitFiftyFifty(): void {
  const total = Number(this.cartTotal() || 0);
  const half = parseFloat((total / 2).toFixed(2));
  this.splitCardAmount.set(half);
}

// Execute Split Sale
public async finalizeSplitPayment(): Promise<void> {
  const total = Number(this.cartTotal() || 0);
  const card = Number(this.splitCardAmount() || 0);
  const cash = Number(this.splitCashAmount() || 0);

  if (parseFloat((cash + card).toFixed(2)) !== parseFloat(total.toFixed(2))) {
    this.flashFeedback('⚠️ Το άθροισμα Μετρητών + Κάρτας δεν ισούται με το σύνολο!', 'error');
    return;
  }

  try {
    const cashierName = this.shiftService.currentCashier()?.name || 'Ταμίας';
    
    // Checkout on cart (records Split in transaction DB)
    const tx = await this.cart.checkout('Split' as any, cashierName, total, 0);

    // Record with explicit breakdown into drawer & card batches
    await this.shiftService.recordSaleToShift(total, 'SPLIT', false, { cash, card });

    this.showPaymentModal.set(false);
    this.splitCardAmount.set(0);

    await this.handleFiscalPostProcessing(tx);
    this.flashFeedback(`✔ Ολοκληρώθηκε: €${cash.toFixed(2)} Μετρητά / €${card.toFixed(2)} Κάρτα`, 'success');
  } catch (err: any) {
    this.flashFeedback('⛔ Σφάλμα μεικτής πληρωμής: ' + (err.message || ''), 'error');
  }
}

  // 10. Notifications & Debounce Locks
  public feedbackMessage = signal<string>('');
  public feedbackType = signal<'success' | 'error' | 'info'>('success');
  private feedbackTimer: any = null;
  private isProcessingScan = false;
  private lastScannedCode = '';
  private lastScannedTimestamp = 0;

  // Computed Values
  public pointsDiscountAmount = computed(() => {
    return Number((this.pointsToRedeem() * this.loyaltyService.pointDiscountValue).toFixed(2));
  });

  public finalPayableAmount = computed(() => {
    const total = this.cart.grandTotal() - this.pointsDiscountAmount();
    return Math.max(0, Number(total.toFixed(2)));
  });

  public changeDue = computed(() => {
    if (this.paymentMethod() !== 'CASH' && this.paymentMethod() !== 'SPLIT') return 0;
    const tendered = this.cashTendered();
    const payable = this.finalPayableAmount();
    return tendered >= payable ? Number((tendered - payable).toFixed(2)) : 0;
  });

  public get currentCashier() {
    return this.shiftService.currentCashier();
  }

  // Lifecycle
  async ngOnInit(): Promise<void> {
    this.initHandoverAckListener();
    await this.loadCustomers();
    await this.catalogService.loadInitialCatalog();
    await this.shiftService.initialize();
    await this.refreshPinnedProducts();
    await this.storageQuotaService.initPersistence();
  }

  ngAfterViewInit(): void {
    this.focusBarcodeInput();
  }

  ngOnDestroy(): void {
    if (this.feedbackTimer) {
      clearTimeout(this.feedbackTimer);
      this.feedbackTimer = null;
    }
    if (this.handoverAckChannel) {
      this.handoverAckChannel.close();
      this.handoverAckChannel = null;
    }
    if (this.handoverAckMessageListener) {
      window.removeEventListener('message', this.handoverAckMessageListener);
      this.handoverAckMessageListener = null;
    }
  }

  private initHandoverAckListener(): void {
    const handleAck = (data: any) => {
      if (
        data?.type === 'MARANTH_HANDOVER_ACK' &&
        data?.status === 'ACCEPTED' &&
        this.pendingHandoverId &&
        data?.correlationId === this.pendingHandoverId
      ) {
        this.pendingHandoverId = null;
        this.cart.clear();
        this.activeCustomer.set(null);
        this.flashFeedback('✔ Το τιμολόγιο παραλήφθηκε από το Maranth Hub — το καλάθι καθαρίστηκε!', 'success');
      }
    };

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        this.handoverAckChannel = new BroadcastChannel('maranth_cart_handover_bus');
        this.handoverAckChannel.onmessage = (event) => handleAck(event.data);
      }
    } catch (e) {
      console.warn('[POS Bridge] BroadcastChannel ACK listener skipped:', e);
    }

    this.handoverAckMessageListener = (event: MessageEvent) => handleAck(event.data);
    window.addEventListener('message', this.handoverAckMessageListener);
  }

  public getActiveCompanyProfile(): MarketCompanyProfile {
    const activeShop = this.tenantConfig.activeShop();
    return {
      storeName: activeShop?.name || 'MARANTH SUPERMARKET',
      address: activeShop?.address || '',
      afm: activeShop?.afm || this.myDataService?.credentials?.()?.issuerAfm || '',
      doy: activeShop?.doy || '',
      phone: activeShop?.phone || ''
    };
  }

  public appendPin(digit: string): void {
    if (this.pinInput().length < 6) {
      this.pinInput.update(p => p + digit);
      this.pinError.set('');
    }
  }

  public clearPin(): void {
    this.pinInput.set('');
    this.pinError.set('');
  }

 public async handlePinSubmit(pin: string): Promise<void> {
    const cleanPin = pin ? pin.trim() : '';
    console.log('[handlePinSubmit TRIGGERED WITH PIN]', cleanPin);

    if (!cleanPin) return;

    const res = await this.shiftService.loginWithPin(cleanPin);
    console.log('[LOGIN WITH PIN RESULT]', res);

    if (res.success) {
      this.pinError.set('');
      this.pinInput.set('');
      this.flashFeedback(res.message, 'success');
      this.focusBarcodeInput();
    } else {
      this.pinError.set(res.message || 'Λάθος PIN. Δοκιμάστε ξανά.');
      this.pinInput.set('');
    }
  }

  public lockTerminal(): void {
    this.showNewShiftModal.set(false);
    this.showShiftHandoverModal.set(false);
    this.shiftService.lockTerminal();
  }

  // Alias in case any template button or modal still calls submitPin directly
  public submitPin(pinFromPad?: string): Promise<void> {
    return this.handlePinSubmit(pinFromPad || this.pinInput());
  }

  public selectCashierForShift(cashier: Cashier): void {
    this.selectedShiftCashierId.set(cashier.id);
    this.nextShiftCashierPin.set('');
    this.nextShiftError.set('');
  }

  public onNextShiftFloatChange(val: any): void {
    const parsed = parseFloat(val);
    this.nextShiftFloat.set(isNaN(parsed) ? 0 : parsed);
  }

  public async confirmStartNewShift(payload?: StartShiftPayload): Promise<void> {
    if (this.isStartingShift()) return;

    const selectedId = (payload?.cashierId ?? this.selectedShiftCashierId()).trim();
    const pin = (payload?.pin ?? this.nextShiftCashierPin()).trim();
    const floatAmt = Number(payload?.openingFloat ?? this.nextShiftFloat()) || 0;

    if (!selectedId) {
      this.nextShiftError.set('Παρακαλώ επιλέξτε ταμία.');
      return;
    }

    if (!pin || pin.length < 4) {
      this.nextShiftError.set('Εισάγετε το 4-ψήφιο PIN σας.');
      return;
    }

    this.isStartingShift.set(true);
    this.nextShiftError.set('');

    try {
      const res = await this.shiftService.loginCashierById(selectedId, pin, floatAmt);

      if (res.success) {
        this.showNewShiftModal.set(false);
        this.selectedShiftCashierId.set('');
        this.nextShiftCashierPin.set('');
        this.nextShiftError.set('');
        this.flashFeedback(`✔ Η βάρδια άνοιξε με μαγιά €${floatAmt.toFixed(2)}`, 'success');
        this.focusBarcodeInput();
      } else {
        this.nextShiftError.set(res.message || 'Λανθασμένο PIN.');
        this.nextShiftCashierPin.set('');
      }
    } finally {
      this.isStartingShift.set(false);
    }
  }

  public switchCashier(): void {
    const confirmSwitch = confirm('Θέλετε να κλειδώσετε το ταμείο για αλλαγή ταμία;');
    if (confirmSwitch) {
      this.shiftService.lockTerminal();
    }
  }

  public async handlePrintXReport(): Promise<void> {
    const shift = this.shiftService.currentShift();
    if (!shift) {
      this.flashFeedback('⚠️ Δεν υπάρχει ενεργή βάρδια για έκδοση "Χ".', 'error');
      return;
    }

    try {
      const company = this.getActiveCompanyProfile();
      await this.bridge.printShiftReport({
        ...shift,
        company,
        registerId: this.tenantConfig.activeShop()?.defaultRegister || 'REG-01'
      } as any, 'X');

      this.flashFeedback('✔ Το Ενδιάμεσο Δελτίο "Χ" εκτυπώθηκε!', 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[X-Report Bridge Error]', msg);
      this.flashFeedback('⛔ Σφάλμα εκτύπωσης "Χ": ' + msg, 'error');
    } finally {
      this.focusBarcodeInput();
    }
  }

  public printXReportSlip(): Promise<void> {
    return this.handlePrintXReport();
  }

  public onPrintXReport(): Promise<void> {
    return this.handlePrintXReport();
  }

  public async handleShiftClose(countedCash: number = 0): Promise<void> {
    const active = this.shiftService.currentShift();
    if (!active) {
      this.flashFeedback('⚠️ Δεν υπάρχει ενεργή βάρδια προς κλείσιμο.', 'error');
      return;
    }

    try {
      const company = this.getActiveCompanyProfile();
      
      try {
        await this.bridge.printShiftReport({
          ...active,
          company,
          registerId: this.tenantConfig.activeShop()?.defaultRegister || 'REG-01'
        } as any, 'Z');
      } catch (printErr) {
        console.warn('[Z-Report Print Failed, proceeding to close shift]:', printErr);
      }

      const reportSnapshot = await this.shiftService.closeShift(countedCash);
      this.showShiftHandoverModal.set(false);

      const defaultFloat = this.tenantConfig.activeShop()?.defaultFloat ?? 50;
      this.nextShiftFloat.set(defaultFloat);
      this.nextShiftCashierPin.set('');
      this.selectedShiftCashierId.set('');
      this.nextShiftError.set('');
      
      this.shiftService.lockTerminal();
      this.showNewShiftModal.set(true);

      const sign = (reportSnapshot.variance || 0) >= 0 ? '+' : '';
      this.flashFeedback(`✔ Η βάρδια έκλεισε. Διαφορά: ${sign}€${(reportSnapshot.variance || 0).toFixed(2)}`, 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.flashFeedback('⛔ Σφάλμα: ' + msg, 'error');
    }
  }

  public onCloseZReport(countedCash: number = 0): Promise<void> {
    return this.handleShiftClose(countedCash);
  }

  public async executeCashIn(): Promise<void> {
    const amount = this.cashMovementAmount();
    const reason = this.cashMovementReason();

    if (amount <= 0) {
      this.flashFeedback('Εισάγετε έγκυρο ποσό', 'error');
      return;
    }

    await this.shiftService.recordCashMovement('IN', amount, reason);
    this.flashFeedback(`✔ Προστέθηκαν €${amount.toFixed(2)} στο ταμείο`, 'success');
    this.showCashDrawerModal.set(false);
    this.cashMovementAmount.set(0);
    this.focusBarcodeInput();
  }

  public async handleCashLogSubmit(evt: CashLogEvent): Promise<void> {
    await this.shiftService.recordCashMovement(evt.type, evt.amount, evt.reason);
    this.showCashDrawerModal.set(false);
    this.flashFeedback('✔ Καταχωρήθηκε ' + evt.type + ': €' + evt.amount.toFixed(2), 'success');
    this.focusBarcodeInput();
  }

  public handleDenominationConfirm(totalAmount: number): void {
    const shift = this.shiftService.currentShift();
    if (shift) {
      shift.countedCashInDrawer = totalAmount;
    }
    this.showDenominationModal.set(false);
  }

  public openPayment(): void {
    if (this.cart.items().length === 0) return;
    const payable = this.finalPayableAmount();
    this.paymentMethod.set('CASH');
    this.cashTendered.set(Math.ceil(payable) || payable);
    this.cardAmount.set(payable);
    this.isCardProcessing.set(false);
    this.isCompletingSale.set(false);
    this.showPaymentModal.set(true);
  }

  public selectPaymentMethod(method: UiPaymentMethod): void {
    this.paymentMethod.set(method);
    if (method === 'CARD') {
      this.cardAmount.set(this.finalPayableAmount());
      this.cashTendered.set(0);
    } else if (method === 'CASH') {
      this.cashTendered.set(Math.ceil(this.finalPayableAmount()));
      this.cardAmount.set(0);
    } else if (method === 'SPLIT') {
      const half = Number((this.finalPayableAmount() / 2).toFixed(2));
      this.cashTendered.set(half);
      this.cardAmount.set(Number((this.finalPayableAmount() - half).toFixed(2)));
    } else if (this.paymentMethod() === 'DEBIT') {
  // If user typed a name but forgot to hit "+ Προσθήκη", auto-create it now:
  if (!this.selectedCustomerId() && this.customerInputName().trim()) {
    this.createCustomerOnTheFly();
  }

  if (!this.selectedCustomerId()) {
    this.flashFeedback('⚠️ Επιλέξτε ή πληκτρολογήστε όνομα πελάτη για το βερεσέ.', 'error');
    return;
  }
}
  }

  public setTender(amount: number): void {
    this.cashTendered.set(amount);
  }

  public async processCardPayment(): Promise<void> {
    this.isCardProcessing.set(true);
    try {
      const cashierName = this.shiftService.currentCashier()?.name || 
        `Ταμίας [${this.tenantConfig.activeShop()?.code || 'REG'}]`;
      const tx = await this.cart.checkout('Card', cashierName, this.cardAmount(), 0);
      const isSplit = this.paymentMethod() === 'SPLIT';

      await this.shiftService.recordSaleToShift(
  this.cart.grandTotal(),
  this.paymentMethod(), // 'CASH' | 'CARD' | 'SPLIT' | 'DEBIT'
  false,
  isSplit ? { cash: this.cashLogAmount(), card: this.cardAmount() } : undefined
);

      this.isCardProcessing.set(false);
      this.cardTxSuccess.set(true);
      this.showPaymentModal.set(false);

      await this.handleFiscalPostProcessing(tx);
      this.flashFeedback('✔ Card Payment Approved & Recorded', 'success');
    } catch (err: any) {
      this.isCardProcessing.set(false);
      this.flashFeedback('⛔ ' + (err.message || 'Card Payment Failed'), 'error');
    } finally {
      this.focusBarcodeInput();
    }
  }

  public async completeSale(): Promise<void> {
  if (this.isCompletingSale()) return;
  this.isCompletingSale.set(true);

  const uiMethod = this.paymentMethod();
  
  // 1. Properly map all 4 payment types
  const mappedMethod: DbPaymentMethod = 
    uiMethod === 'CARD' ? 'Card' : 
    uiMethod === 'SPLIT' ? 'Split' : 
    uiMethod === 'DEBIT' ? 'Debit' : 'Cash';

  const activeCust = this.loyaltyService?.activeCustomer ? this.loyaltyService.activeCustomer() : null;
  const redeemed = this.pointsToRedeem ? this.pointsToRedeem() : 0;
  
  const cashierName = this.shiftService.currentCashier()?.name || 
    `Ταμίας [${this.tenantConfig.activeShop()?.code || 'REG'}]`;

  // 2. Validate DEBIT customer selection
  if (uiMethod === 'DEBIT') {
    if (!this.selectedCustomerId() && this.customerInputName().trim()) {
      await this.createCustomerOnTheFly();
    }
    if (!this.selectedCustomerId()) {
      this.flashFeedback('⛔ Επιλέξτε ή καταχωρήστε πελάτη για το βερεσέ.', 'error');
      this.isCompletingSale.set(false);
      return;
    }
  }

  try {
    const tx = await this.cart.checkout(
      mappedMethod,
      cashierName,
      this.cashTendered ? this.cashTendered() : 0,
      this.changeDue ? this.changeDue() : 0
    );

    // 3. Compute explicit cash and card breakdown for the shift ledger
    const totalAmount = Number(tx.grandTotal) || 0;
    const isSplit = uiMethod === 'SPLIT';
    const splitDetails = {
      cash: isSplit ? Number(this.cashTendered() || 0) : (uiMethod === 'CASH' ? totalAmount : 0),
      card: isSplit ? Number(this.cardAmount() || 0) : (uiMethod === 'CARD' ? totalAmount : 0)
    };

    // 4. Record to shift with splitDetails
    await this.shiftService.recordSaleToShift(
      totalAmount, 
      mappedMethod, 
      false, 
      splitDetails
    );

    // 5. Update Customer Ledger if DEBIT ("Βερεσέ")
    if (uiMethod === 'DEBIT' && this.selectedCustomerId()) {
      const custId = this.selectedCustomerId()!;
      const customer = await marketDb.customers.get(custId);
      if (customer) {
        const newDebt = parseFloat(((Number(customer.currentDebt) || 0) + totalAmount).toFixed(2));
        await marketDb.customers.update(custId, { currentDebt: newDebt });
        await this.loadCustomers();
      }
    }

    // 6. Reset Form & UI Signals
    this.pointsToRedeem?.set?.(0);
    this.showPaymentModal.set(false);
    this.selectedCustomerId?.set(null);
    this.customerInputName?.set('');
    this.cardAmount?.set(0);
    this.paymentMethod?.set('CASH');

    if (activeCust && this.loyaltyService?.processPostSale) {
      try {
        const { pointsEarned } = await this.loyaltyService.processPostSale(activeCust, tx.grandTotal, redeemed);
        tx.pointsEarned = pointsEarned;
      } catch (loyaltyErr) {
        console.warn('[Loyalty]', loyaltyErr);
      }
    }

    await this.handleFiscalPostProcessing(tx);
    this.flashFeedback('✔ Η πώληση ολοκληρώθηκε!', 'success');
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error('[Sale Error]', errorMsg);
    this.flashFeedback('⛔ Σφάλμα: ' + errorMsg, 'error');
  } finally {
    this.isCompletingSale.set(false);
    this.focusBarcodeInput?.();
  }
}

public combinedPaymentTotal = computed(() => {
  return Number(this.cashLogAmount() || 0) + Number(this.cardAmount() || 0);
});

  private async handleFiscalPostProcessing(tx: TransactionRecord): Promise<void> {
    const companyProfile = this.getActiveCompanyProfile();
    const activeShop = this.tenantConfig.activeShop();
    const fiscalMode = activeShop?.fiscalMode || 'NONE';

    // 1. Group cart items into exact VAT buckets (24%, 13%, 6%, 0%) for ΦΗΜ & myDATA
    const vatMap = new Map<number, { rate: number; net: number; vat: number }>();
    const normalizedItems = (tx.items || []).map((item: any) => {
      const qty = Number(item.quantity ?? 1) || 1;
      const vatRate = Number(item.product?.vatRate ?? 13);
      const lineGross = Number(
        item.lineTotal ?? Number(item.unitPrice ?? item.product?.price ?? 0) * qty
      );
      const lineNet = Number((lineGross / (1 + vatRate / 100)).toFixed(2));
      const lineVat = Number((lineGross - lineNet).toFixed(2));

      const bucket = vatMap.get(vatRate) || { rate: vatRate, net: 0, vat: 0 };
      bucket.net = Number((bucket.net + lineNet).toFixed(2));
      bucket.vat = Number((bucket.vat + lineVat).toFixed(2));
      vatMap.set(vatRate, bucket);

      return {
        name: item.product?.name || 'Προϊόν',
        quantity: qty,
        price: Number((lineGross / qty).toFixed(4)),
        vatRate,
      };
    });

    const mappedPayMethod: 'CASH' | 'CARD_EFTPOS' | 'MIXED' =
      tx.paymentMethod === 'Card'
        ? 'CARD_EFTPOS'
        : tx.paymentMethod === 'Split'
        ? 'MIXED'
        : 'CASH';

    // 2. Dispatch to FiscalSyncService ('FHM' local PHP bridge, 'PROVIDER' ΥΠΑΗΕΣ, or 'NONE')
    const fiscalPayload: Omit<FiscalTransaction, 'status' | 'retryCount'> = {
      localOrderId: String(tx.id || `ORD-${Date.now()}`),
      storeCode: activeShop?.code || this.tenantConfig.activeShopCode(),
      timestamp: Number(tx.timestamp || Date.now()),
      receiptType: 'ALP',
      paymentMethod: mappedPayMethod,
      totalGross: Number(tx.grandTotal || 0),
      vatAmounts: Array.from(vatMap.values()),
      items: normalizedItems,
      splitDetails: (tx as any).splitDetails,
      fiscalMode,
    };

    const fiscalRes = await this.fiscalSync.processSale(fiscalPayload);

    // 3. Merge returned signature (ΠΑΗΨΣ) / MARK / UID / QR back onto TransactionRecord
    (tx as any).fiscalMode = fiscalRes.fiscalMode;
    (tx as any).fhmSignature = fiscalRes.signature;
    tx.mydataMark = fiscalRes.mark;
    tx.mydataUid = fiscalRes.uid;
    tx.mydataQrUrl = fiscalRes.qrUrl;
    tx._syncStatus = fiscalRes.status === 'completed' ? 'synced' : 'dirty';

    if (fiscalRes.status !== 'completed' && fiscalRes.errorMessage) {
      this.flashFeedback(`⚠️ Φορολογική ουρά: ${fiscalRes.errorMessage}`, 'info');
    }

    // 4. Persist updated transaction in Dexie DB
    try {
      await marketDb.transactions.put(tx);
    } catch (dbErr) {
      console.error('[DB] Failed updating tx with fiscal data:', dbErr);
    }

    // 5. Print receipt ONLY in non-FHM modes (InfoPos EXS II / ΦΗΜ prints directly on its own thermal roll)
    if (fiscalMode !== 'FHM') {
      try {
        await this.receiptPrinter.printReceipt({
          ...tx,
          items: normalizedItems,
          vatAmounts: Array.from(vatMap.values()),
          paymentMethod: mappedPayMethod,
          fiscalMode: fiscalRes.fiscalMode,
          signature: fiscalRes.signature,
          mark: fiscalRes.mark,
          uid: fiscalRes.uid,
          qrUrl: fiscalRes.qrUrl,
        });
      } catch (printErr) {
        console.warn('[ReceiptPrinterService] Falling back to browser preview:', printErr);
        this.openBrowserReceiptPreview(tx, companyProfile);
      }
    }
  }

  public openBrowserReceiptPreview(tx: TransactionRecord, company: MarketCompanyProfile): void {
    const printWin = window.open('', '_blank', 'width=440,height=750,menubar=no,toolbar=no,location=no,status=no');
    if (!printWin) {
      alert('Το πρόγραμμα περιήγησης μπλόκαρε το παράθυρο εκτύπωσης. Επιτρέψτε τα popups για το ταμείο.');
      return;
    }

    const items = tx.items || [];
    const itemsHtml = items.map(item => {
      const qtyStr = item.product?.isWeighted 
        ? `${Number(item.quantity).toFixed(3)} kg` 
        : `${item.quantity}x`;
      const unitPriceStr = `€${Number(item.unitPrice || 0).toFixed(2)}`;
      const lineTotalStr = `€${Number(item.lineTotal || (item.unitPrice ?? 0 * item.quantity)).toFixed(2)}`;

      return `
        <tr>
          <td style="padding: 2px 0; text-align: left; vertical-align: top;">
            <div style="font-weight: bold;">${item.product?.name || 'Προϊόν'}</div>
            <div style="font-size: 10px; color: #444;">${qtyStr} @ ${unitPriceStr}</div>
          </td>
          <td style="padding: 2px 0; text-align: right; vertical-align: top; font-weight: bold; white-space: nowrap;">
            ${lineTotalStr}
          </td>
        </tr>
      `;
    }).join('');

    const vatRate = 13; // Greek grocery standard VAT
    const grossTotal = Number(tx.grandTotal || 0);
    const netTotal = grossTotal / (1 + vatRate / 100);
    const vatTotal = grossTotal - netTotal;

    const receiptDate = tx.timestamp ? new Date(tx.timestamp) : new Date();
    const dateFormatted = receiptDate.toLocaleDateString('el-GR');
    const timeFormatted = receiptDate.toLocaleTimeString('el-GR');

    const paymentLabel = 
      tx.paymentMethod === 'Card' ? 'ΚΑΡΤΑ / POS' :
      tx.paymentMethod === 'Split' ? 'ΜΕΙΚΤΗ (ΜΕΤΡΗΤΑ + ΚΑΡΤΑ)' :
      tx.paymentMethod === 'Debit' ? 'ΒΕΡΕΣΕ (ΤΕΦΤΕΡΙ)' : 'ΜΕΤΡΗΤΑ';

    printWin.document.open();
    printWin.document.write(`
      <!DOCTYPE html>
      <html lang="el">
      <head>
        <meta charset="utf-8" />
        <title>Απόδειξη #${tx.id || ''}</title>
        <style>
          @page {
            size: 80mm auto;
            margin: 0;
          }
          body {
            font-family: 'Courier New', Courier, monospace;
            font-size: 11px;
            color: #000;
            width: 72mm;
            margin: 0 auto;
            padding: 8px 4px;
            line-height: 1.25;
          }
          .center { text-align: center; }
          .bold { font-weight: 900; }
          .flex { display: flex; justify-content: space-between; }
          .divider { border-top: 1px dashed #000; margin: 5px 0; }
          .double-divider { border-top: 2px solid #000; margin: 6px 0; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; }
          .qr-placeholder { font-size: 9px; word-break: break-all; margin-top: 4px; }
        </style>
      </head>
      <body>
        <div class="center bold" style="font-size: 13px;">${company.storeName || 'SUPER MARKET'}</div>
        <div class="center">${company.address || ''}</div>
        <div class="center">ΑΦΜ: ${company.afm || '-'} • ΔΟΥ: ${company.doy || '-'}</div>
        <div class="center">ΤΗΛ: ${company.phone || '-'}</div>

        <div class="double-divider"></div>
        <div class="center bold">ΝΟΜΙΜΗ ΑΠΟΔΕΙΞΗ ΛΙΑΝΙΚΗΣ</div>
        <div class="center" style="font-size: 10px;">ΑΡ. ΣΥΝΑΛΛΑΓΗΣ: #${tx.id || '---'}</div>
        <div class="divider"></div>

        <div class="flex">
          <span>ΗΜ/ΝΙΑ: ${dateFormatted}</span>
          <span>ΩΡΑ: ${timeFormatted}</span>
        </div>
        <div class="flex">
          <span>ΤΑΜΙΑΣ: ${tx.cashierName || 'Ταμίας'}</span>
        </div>

        <div class="divider"></div>
        <table>
          <tbody>
            ${itemsHtml}
          </tbody>
        </table>
        <div class="divider"></div>

        <div class="flex" style="font-size: 10px;">
          <span>ΚΑΘΑΡΗ ΑΞΙΑ:</span>
          <span>€${netTotal.toFixed(2)}</span>
        </div>
        <div class="flex" style="font-size: 10px;">
          <span>Φ.Π.Α. (${vatRate}%):</span>
          <span>€${vatTotal.toFixed(2)}</span>
        </div>
        
        <div class="double-divider"></div>
        <div class="flex bold" style="font-size: 14px;">
          <span>ΣΥΝΟΛΟ:</span>
          <span>€${grossTotal.toFixed(2)}</span>
        </div>
        <div class="divider"></div>

        <div class="flex">
          <span>ΤΡΟΠΟΣ ΠΛΗΡΩΜΗΣ:</span>
          <span class="bold">${paymentLabel}</span>
        </div>

        ${tx.cashTendered ? `
          <div class="flex">
            <span>ΜΕΤΡΗΤΑ:</span>
            <span>€${Number(tx.cashTendered).toFixed(2)}</span>
          </div>
        ` : ''}

        ${tx.changeDue ? `
          <div class="flex bold">
            <span>ΡΕΣΤΑ:</span>
            <span>€${Number(tx.changeDue).toFixed(2)}</span>
          </div>
        ` : ''}

        ${tx.mydataMark ? `
          <div class="divider"></div>
          <div class="center bold" style="font-size: 10px;">myDATA MARK: ${tx.mydataMark}</div>${tx.mydataUid ? `<div class="center" style="font-size: 9px;">UID: ${tx.mydataUid}</div>` : ''}
        ` : ''}

        <div class="double-divider"></div>
        <div class="center bold" style="font-size: 10px;">ΕΥΧΑΡΙΣΤΟΥΜΕ ΓΙΑ ΤΗΝ ΠΡΟΤΙΜΗΣΗ ΣΑΣ!</div>
        <div class="center" style="font-size: 9px; margin-top: 4px;">maranth pos • digital receipt</div>

        <script>
          window.onload = function() {
            setTimeout(function() {
              window.print();
            }, 300);
          };
        </script>
      </body>
      </html>
    `);
    printWin.document.close();
  }

  public openEmployeeModal(): void {
    this.employeeForm = {
      name: '',
      pin: '',
      role: 'CASHIER',
      storeId: this.tenantConfig.activeShopCode()
    };
    this.showEmployeeModal.set(true);
  }

  public async handleSaveEmployee(payload?: {
    name?: string;
    pin?: string;
    role?: CashierRole;
    storeId?: string;
  }): Promise<void> {
    if (this.isSavingEmployee()) return;

    const data = payload || this.employeeForm;
    const cleanName = (data.name || '').trim();
    const cleanPin = (data.pin || '').trim();

    if (!cleanName) {
      alert('Συμπληρώστε όνομα υπαλλήλου.');
      return;
    }
    if (!cleanPin || cleanPin.length < 4) {
      alert('Το PIN πρέπει να είναι τουλάχιστον 4 ψηφία.');
      return;
    }

    const currentShopAdminPin = this.tenantConfig.activeShop()?.adminPinHash;
    if (currentShopAdminPin && cleanPin === currentShopAdminPin.trim()) {
      alert('Το PIN αυτό είναι δεσμευμένο ως διαχειριστικό PIN του καταστήματος.');
      return;
    }

    this.isSavingEmployee.set(true);

    try {
      const res = await this.shiftService.createCashier({
        name: cleanName,
        pin: cleanPin,
        role: data.role || 'CASHIER',
        storeId: data.storeId || this.tenantConfig.activeShopCode(),
        isActive: true
      });

      if (!res.success) {
        alert(res.message);
        return;
      }

      this.employeeForm = {
        name: '',
        pin: '',
        role: 'CASHIER',
        storeId: this.tenantConfig.activeShop().code || 'mar-market'
      };
      this.showEmployeeModal.set(false);
      this.flashFeedback(`✔ Ο χρήστης "${cleanName}" αποθηκεύτηκε!`, 'success');
    } catch (err) {
      console.error('Save employee error:', err);
      alert('Σφάλμα κατά την αποθήκευση.');
    } finally {
      this.isSavingEmployee.set(false);
      this.focusBarcodeInput();
    }
  }

  public async refreshPinnedProducts(): Promise<void> {
    const activeShopCode = this.tenantConfig.activeShopCode();
    const all = await marketDb.products.toArray();

    const storeProducts = all.filter(p => {
      const itemStore = p.storeId || 'mar-market';
      return itemStore === activeShopCode && p.isActive !== false;
    });

    const pinned = storeProducts.filter(p => p.isPinned === true || (p.isPinned as any) === 1 || (p.isPinned as any) === 'true');
    this.pinnedProducts.set(pinned.length > 0 ? pinned : storeProducts.slice(0, 24));
  }

  public focusBarcodeInput(): void {
    setTimeout(() => {
      const isAnyModalOpen = this.showQuickRegisterModal() || this.showPaymentModal() || 
                             this.showPriceCheckModal() || this.showCashDrawerModal() || 
                             this.showCustomerModal() || this.showShiftHandoverModal() || 
                             this.showWeightModal() || 
                             this.showMyDataConfig() || this.showOutOfStockModal() || 
                             this.showEmployeeModal() || this.showDiscountModal() || 
                             this.shiftService.isLocked();

      if (this.barcodeInputRef?.nativeElement && !isAnyModalOpen) {
        this.barcodeInputRef.nativeElement.focus();
      }
    }, 50);
  }

  public flashFeedback(msg: string, type: 'success' | 'error' | 'info' = 'success'): void {
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
    this.feedbackMessage.set(msg);
    this.feedbackType.set(type);
    this.scanFeedback.set(msg);

    this.feedbackTimer = setTimeout(() => {
      this.feedbackMessage.set('');
      this.scanFeedback.set(null);
    }, 2500);
  }

  @HostListener('window:keydown', ['$event'])
  onGlobalKey(event: KeyboardEvent): void {
    const isModalOpen =
      this.showQuickRegisterModal() ||
      this.showPaymentModal() ||
      this.showPriceCheckModal() ||
      this.showCashDrawerModal() ||
      this.showCustomerModal() ||
      this.showShiftHandoverModal() ||
      this.showWeightModal() ||
      this.showMyDataConfig() ||
      this.showOutOfStockModal() ||
      this.showEmployeeModal() ||
      this.showDiscountModal() ||
      this.shiftService.isLocked();

    if (this.showOutOfStockModal() && (event.key === 'Enter' || event.key === 'Escape')) {
      event.preventDefault();
      this.closeOutOfStockModal();
      return;
    }

    const target = event.target as HTMLElement | null;
    const isTypingInField =
      target?.tagName === 'INPUT' ||
      target?.tagName === 'TEXTAREA' ||
      target?.tagName === 'SELECT';

    // Only capture global scanner keystrokes when focus is NOT already inside an input field
    if (!isTypingInField) {
      this.scanner.handleGlobalKey(event, isModalOpen, (code) => this.onBarcodeScanned(code));
    }

    if (event.code === 'Space' && !this.showPaymentModal() && this.cart.items().length > 0) {
      if (!isTypingInField) {
        event.preventDefault();
        this.openPayment();
      }
    } else if (event.key === 'F2') {
      event.preventDefault();
      this.openPriceCheck();
    } else if (event.key === 'F4') {
      event.preventDefault();
      this.toggleHoldTicket();
    } else if (event.key === 'F12') {
      event.preventDefault();
      this.shiftService.lockScreen();
    }
  }

  public async onBarcodeScanned(explicitCode?: string): Promise<void> {
    const raw = explicitCode || this.searchQuery() || this.barcodeInputRef?.nativeElement?.value || '';
    const code = raw.trim();

    this.searchQuery.set('');
    this.searchResults.set([]);
    if (this.barcodeInputRef?.nativeElement) {
      this.barcodeInputRef.nativeElement.value = '';
    }

    if (!code) {
      this.focusBarcodeInput();
      return;
    }

    const now = Date.now();
    if (this.isProcessingScan || (code === this.lastScannedCode && now - this.lastScannedTimestamp < 600)) {
      return;
    }

    this.isProcessingScan = true;
    this.lastScannedCode = code;
    this.lastScannedTimestamp = now;
    this.isBarcodeProcessing.set(true);

    try {
      const res = await this.scanner.resolveBarcode(code);

      if (res.type === 'added') {
        this.flashFeedback(res.message, 'success');
      } else if (res.type === 'blocked') {
        this.flashFeedback(res.message, 'error');
      } else if (res.type === 'weighted_prompt' && res.product) {
        this.promptWeight(res.product);
      } else if (res.type === 'discovered' && res.externalMatch) {
        this.discoveredExternalProduct.set(res.externalMatch);
        this.showQuickRegisterModal.set(true);
      }
    } catch (err) {
      console.error('Barcode resolution error:', err);
    } finally {
      this.isBarcodeProcessing.set(false);
      this.isProcessingScan = false;
      this.focusBarcodeInput();
    }
  }

  public onSearchEnter(event?: Event): void {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }

    const query = this.searchQuery().trim();
    if (!query) return;

    if (/^\d{8,14}$/.test(query)) {
      this.onBarcodeScanned(query);
      return;
    }

    if (this.searchResults().length === 1) {
      this.selectProduct(this.searchResults()[0]);
      return;
    }
    this.onBarcodeScanned(query);
  }

  public checkExpiryStatus(expireDate?: string): 'VALID' | 'WARNING' | 'EXPIRED' {
    if (!expireDate) return 'VALID';
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const exp = new Date(expireDate);
    exp.setHours(0, 0, 0, 0);
    const diffDays = Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    if (diffDays < 0) return 'EXPIRED';
    if (diffDays <= 3) return 'WARNING';
    return 'VALID';
  }

  public async onSearch(query: string): Promise<void> {
    this.searchQuery.set(query);
    const term = query.trim().toLowerCase();
    
    if (term.length >= 2) {
      const all = this.catalogService.products();
      const matches = all.filter(p =>
        (p.name && p.name.toLowerCase().includes(term)) ||
        (p.barcode && p.barcode.toLowerCase().includes(term)) ||
        (p.sku && p.sku.toLowerCase().includes(term)) ||
        (p.id && String(p.id).toLowerCase() === term)
      ).slice(0, 12);
      this.searchResults.set(matches);
    } else {
      this.searchResults.set([]);
    }
  }

  public selectProduct(product: Product): void {
    // 1. Expired Guard -> Open Modal
  if (product.expire && this.checkExpiryStatus(product.expire) === 'EXPIRED') {
    this.pendingExpiredProduct.set(product);
    this.showExpiredModal.set(true);
    this.searchQuery.set('');
    this.searchResults.set([]);
    return;
  }
    const currentStock = product.stockQuantity ?? 0;

    if (currentStock <= 0) {
      this.outOfStockProduct.set(product);
      this.showOutOfStockModal.set(true);
      this.searchQuery.set('');
      this.searchResults.set([]);
      return;
    }

    const currentInCart = this.cart.items().find(i => (i.product.id || i.product.barcode) === (product.id || product.barcode))?.quantity || 0;
    if (!product.isWeighted && (currentInCart + 1) > currentStock) {
      this.outOfStockProduct.set(product);
      this.showOutOfStockModal.set(true);
      this.searchQuery.set('');
      this.searchResults.set([]);
      return;
    }

    if (product.isWeighted) {
      this.promptWeight(product);
    } else {
      this.cart.addItem(product, 1);
    }

    this.searchQuery.set('');
    this.searchResults.set([]);
    this.focusBarcodeInput();
  }

  public openCartDiscountModal(): void {
    this.discountScope.set('CART');
    this.selectedDiscountItem.set(null);
    this.customDiscountInput.set(this.cart.cartDiscountPercent() || 10);
    this.showDiscountModal.set(true);
  }

  public openItemDiscountModal(item: CartItem): void {
    this.discountScope.set('ITEM');
    this.selectedDiscountItem.set(item);
    this.customDiscountInput.set(item.discountPercent || 10);
    this.showDiscountModal.set(true);
  }

  public applyDiscount(percent: number): void {
    if (this.discountScope() === 'CART') {
      this.cart.setCartDiscount(percent);
      this.flashFeedback(percent > 0 ? `✔ Έκπτωση Καλαθιού: ${percent}%` : 'Καθαρισμός Έκπτωσης', 'success');
    } else if (this.selectedDiscountItem()) {
      const prod = this.selectedDiscountItem()!.product;
      this.cart.setItemDiscount(prod.id || prod.barcode, percent);
      this.flashFeedback(percent > 0 ? `✔ Έκπτωση ${percent}% στο "${prod.name}"` : 'Καθαρισμός Έκπτωσης', 'success');
    }
    this.showDiscountModal.set(false);
    this.focusBarcodeInput();
  }

  public closeOutOfStockModal(): void {
    this.showOutOfStockModal.set(false);
    this.outOfStockProduct.set(null);
    this.focusBarcodeInput();
  }

  public promptWeight(product: Product): void {
    this.activeWeightedProduct.set(product);
    this.inputWeightKg.set(1.0);
    this.showWeightModal.set(true);
  }

  public confirmWeight(): void {
    const product = this.activeWeightedProduct();
    if (product && this.inputWeightKg() > 0) {
      const stock = product.stockQuantity ?? 0;
      if (this.inputWeightKg() > stock) {
        this.flashFeedback(`⚠️ Μη επαρκές απόθεμα (${stock.toFixed(3)} kg διαθέσιμα)`, 'error');
        return;
      }

      this.cart.addProduct(product, this.inputWeightKg());
      this.showWeightModal.set(false);
      this.activeWeightedProduct.set(null);
      this.flashFeedback('✔ ' + product.name + ' (' + this.inputWeightKg() + ' kg)', 'success');
      this.focusBarcodeInput();
    }
  }

  public async handleQuickRegisterConfirmed(evt: QuickRegisterConfirmEvent): Promise<void> {
    const registered = await this.catalogService.autoRegisterProduct(evt);
    this.showQuickRegisterModal.set(false);
    this.discoveredExternalProduct.set(null);
    this.cart.addProduct(registered);
    await this.refreshPinnedProducts();
    this.flashFeedback('✔ Προστέθηκε: ' + registered.name + ' (€' + registered.price.toFixed(2) + ')', 'success');
    this.focusBarcodeInput();
  }

  public handleQuickRegisterCancelled(): void {
    this.showQuickRegisterModal.set(false);
    this.discoveredExternalProduct.set(null);
    this.focusBarcodeInput();
  }

  public handlePriceCheckAddToCart(product: Product): void {
    if (product.isWeighted) {
      this.promptWeight(product);
    } else {
      this.cart.addProduct(product);
      this.flashFeedback('✔ ' + product.name, 'success');
    }
    this.showPriceCheckModal.set(false);
    this.focusBarcodeInput();
  }

  public handlePriceCheckClose(): void {
    this.showPriceCheckModal.set(false);
    this.priceCheckInput.set('');
    this.focusBarcodeInput();
  }

  public async onCustomerSearch(phone: string): Promise<void> {
    if (phone.trim().length >= 3) {
      const results = await this.loyaltyService.searchByPhone(phone);
      this.customerSearchResults.set(results);
    } else {
      this.customerSearchResults.set([]);
    }
  }

  public async handleCustomerQuickAdd(evt: { phone: string; name: string }): Promise<void> {
    const cust = await this.loyaltyService.quickRegisterCustomer(evt.phone, evt.name);
    this.loyaltyService.activeCustomer.set(cust);
    this.showCustomerModal.set(false);
    this.flashFeedback('✔ Νέος Πελάτης: ' + cust.name, 'success');
    this.focusBarcodeInput();
  }

  public selectCustomer(cust: Customer): void {
    this.loyaltyService.activeCustomer.set(cust);
    this.showCustomerModal.set(false);
    this.flashFeedback('✔ Επιλέχθηκε: ' + cust.name + ' (' + cust.loyaltyPoints + ' πόντοι)', 'success');
    this.focusBarcodeInput();
  }

  public toggleHoldTicket(): void {
    if (this.cart.items().length > 0) {
      this.cart.holdCurrentTicket();
      this.flashFeedback('Ticket Held (Parked)', 'success');
    } else if (this.cart.heldTickets().length > 0) {
      this.cart.recallLastTicket();
      this.flashFeedback('Held Ticket Recalled', 'success');
    }
    this.focusBarcodeInput();
  }

  public openPriceCheck(): void {
    this.priceCheckInput.set('');
    this.showPriceCheckModal.set(true);
  }

  public openCustomerModal(): void {
    this.customerSearchResults.set([]);
    this.showCustomerModal.set(true);
  }

  public openCashDrawerModal(type: 'IN' | 'OUT' | 'FLOAT' | 'DROP' = 'IN'): void {
    this.cashLogType.set(type);
    this.showCashDrawerModal.set(true);
  }

  public async openShiftHandover(): Promise<void> {
    const current = this.shiftService.currentCashier();
    if (!this.shiftService.currentShift() && current) {
      await this.shiftService.ensureActiveShiftForCashier(current);
    }
    this.showShiftHandoverModal.set(true);
  }

  public navigateToSpoilage(): void {
    this.router.navigate(['/spoilage']);
  }

  public navigateToZReport(): void {
    this.router.navigate(['/z-report']);
  }

  public navigateToInventory(): void {
    this.router.navigate(['/inventory']);
  }

  public navigateToLabels(): void {
    this.router.navigate(['/labels']);
  }

  public onImageError(event: Event): void {
    const img = event.target as HTMLImageElement;
    if (img) {
      img.onerror = null;
      img.src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="%2364748b" stroke-width="1.5"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2" stroke="%2310b981"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>';
    }
  }

  public async triggerManualSync(): Promise<void> {
    if (!this.syncService.isOnline() || this.syncService.isSyncing()) {
      return;
    }
    await this.syncService.syncAll();
  }

public async handleForceCatalogPull(): Promise<void> {
    try {
      const total = await this.syncService.forcePullCatalog();
      await this.catalogService.loadInitialCatalog();
      await this.refreshPinnedProducts();
      this.flashFeedback(`✔ Ο κατάλογος ενημερώθηκε (${total} προϊόντα)!`, 'success');
    } catch (error) {
      this.flashFeedback('⛔ Σφάλμα κατά τη λήψη του καταλόγου από το Firebase.', 'error');
      console.error(error);
    }
  }

  public hasActiveInvoiceSubscription(): boolean {
    if (this.tenantConfig.isTenantLoading()) {
      return false;
    }

    const shop = this.tenantConfig.activeShop();
    if (!shop || shop.isActive === false) {
      return false;
    }

    const status = String(shop.subscription?.status || '').trim().toUpperCase();
    if (status === 'EXPIRED' || status === 'SUSPENDED' || status === 'NOT_FOUND') {
      return false;
    }

    return this.tenantConfig.isSubscriptionValid();
  }

  public openInvoiceBridgeSelector(): void {
    const cartItems = this.cart.items();
    if (!cartItems || cartItems.length === 0) {
      alert('Το καλάθι είναι άδειο. Προσθέστε προϊόντα πριν την αποστολή στο Invoice Pro.');
      return;
    }
    this.showInvoiceBridgeModal.set(true);
  }

  public confirmBridgeDocument(
    docType: '1.1' | '9.3' | '10.1',
    movePurpose: number = 1
  ): void {
    this.selectedBridgeDocType.set(docType);
    this.selectedBridgeMovePurpose.set(movePurpose);
    this.showInvoiceBridgeModal.set(false);
    this.printCurrentOrLastInvoice(docType, movePurpose);
  }

  public sendBasketToMaranthHub(
    selectedCustomer: Customer | null,
    cartItems: CartItem[],
    docType: '1.1' | '9.3' | '10.1' = '1.1',
    movePurpose: number = 1
  ): void {
    if (this.tenantConfig.isTenantLoading()) {
      this.flashFeedback('⏳ Έλεγχος συνδρομής καταστήματος σε εξέλιξη...', 'info');
      return;
    }

    if (!this.hasActiveInvoiceSubscription()) {
      const subStatus = this.tenantConfig.activeShop()?.subscription?.status;
      const reason =
        subStatus === 'NOT_FOUND'
          ? 'Το κατάστημα δεν βρέθηκε στο σύστημα συνδρομών.'
          : 'Η συνδρομή ηλεκτρονικής τιμολόγησης (Maranth Hub / myDATA) έχει λήξει ή έχει ανασταλεί.';

      alert(`${reason}\nΕπικοινωνήστε με την υποστήριξη για ενεργοποίηση συνδρομής.`);
      return;
    }

    const cleanAfm = String(selectedCustomer?.afm || '').trim();
    const shopCode = this.tenantConfig.activeShop()?.code || this.tenantConfig.activeShopCode();
    const messageId = `pos-handover-${Date.now()}`;
    this.pendingHandoverId = messageId;

    const isMovementOnly = docType === '9.3' || docType === '10.1';

    const handoverPayload = {
      messageId,
      source: 'MARANTH_POS',
      shopCode,
      invoiceType: docType,
      movePurpose,
      issueDate: new Date().toISOString().split('T')[0],
      paymentMethod: 3,
      customer: selectedCustomer
        ? {
            id: selectedCustomer.id,
            afm: cleanAfm,
            legalName: selectedCustomer.name || '',
            doy: (selectedCustomer as any).doy || '',
            country: 'GR',
            branch: Number((selectedCustomer as any).branch ?? 0),
            email: (selectedCustomer as any).email || '',
            phone: selectedCustomer.phone || '',
            street: (selectedCustomer as any).street || (selectedCustomer as any).address || '',
            number: (selectedCustomer as any).number || '',
            postalCode: (selectedCustomer as any).postalCode || '',
            city: (selectedCustomer as any).city || '',
          }
        : undefined,
      items: cartItems.map((item: any, idx: number) => {
        const qty = Number(item.quantity ?? 1) || 1;
        const vatRate = isMovementOnly ? 0 : Number(item.product?.vatRate ?? 24);
        const lineGross = Number(
          item.lineTotal ?? Number(item.unitPrice ?? item.product?.price ?? 0) * qty
        );
        const grossUnit = isMovementOnly ? 0 : Number((lineGross / qty).toFixed(4));
        const netUnit = isMovementOnly
          ? 0
          : Number((grossUnit / (1 + vatRate / 100)).toFixed(4));

        return {
          id: item.product?.id || `pos-item-${idx + 1}`,
          barcode: item.product?.barcode || item.product?.sku || '',
          description: item.product?.name || `Είδος #${idx + 1}`,
          quantity: qty,
          unitPrice: netUnit,
          netUnitPrice: netUnit,
          grossUnitPrice: grossUnit,
          priceIncludesVat: true,
          vatRate,
          vatPercentage: vatRate,
          discountPercentage: isMovementOnly ? 0 : Number(item.discountPercent || 0),
        };
      }),
    };

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel('maranth_cart_handover_bus');
        bc.postMessage({
          type: 'MARANTH_HANDOVER_REQUEST',
          correlationId: messageId,
          payload: handoverPayload,
        });
        bc.close();
      }
    } catch (e) {
      console.warn('[POS Bridge] BroadcastChannel skipped:', e);
    }

    const jsonBytes = new TextEncoder().encode(JSON.stringify(handoverPayload));
    let binary = '';
    jsonBytes.forEach((b) => (binary += String.fromCharCode(b)));
    const base64Url = btoa(binary)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    const hubBaseUrl = 'https://maranth-timologio.vercel.app';
    const targetUrl = `${hubBaseUrl}/invoices/new?shop=${encodeURIComponent(shopCode)}&type=${encodeURIComponent(docType)}&handover=${base64Url}`;
    const hubWin = window.open(targetUrl, 'MaranthHubInvoiceWindow');

    if (hubWin) {
      setTimeout(() => {
        try {
          hubWin.postMessage(
            {
              type: 'MARANTH_HANDOVER_REQUEST',
              correlationId: messageId,
              payload: handoverPayload,
            },
            hubBaseUrl
          );
        } catch {
          // URL query parameter already delivered the payload safely
        }
      }, 1200);
    }

    this.flashFeedback(
      `✔ Στάλθηκε (${cartItems.length} είδη) ως παραστατικό ${docType} στο Invoice Pro!`,
      'success'
    );
  }

  public printCurrentOrLastInvoice(
    docType: '1.1' | '9.3' | '10.1' = this.selectedBridgeDocType(),
    movePurpose: number = this.selectedBridgeMovePurpose()
  ): void {
    // 1. Resolve customer/counterparty
    let selectedCustomer = this.activeCustomer();

    if (!selectedCustomer) {
      if (typeof (this.cart as any).customer === 'function') {
        selectedCustomer = (this.cart as any).customer();
      } else if (typeof (this.cart as any).selectedCustomer === 'function') {
        selectedCustomer = (this.cart as any).selectedCustomer();
      }
    }

    // For internal warehouse transfer (9.3 with movePurpose === 8), customer is optional
    const isInternalTransfer = docType === '9.3' && movePurpose === 8;

    if (!selectedCustomer && !isInternalTransfer) {
      this.selectedBridgeDocType.set(docType);
      this.selectedBridgeMovePurpose.set(movePurpose);
      this.autoPrintAfterCustomerSelect.set(true);
      this.flashFeedback('Επιλέξτε ή καταχωρήστε πελάτη / προμηθευτή (ΑΦΜ)...', 'info');
      this.showCustomerHubModal.set(true);
      return;
    }

    if (selectedCustomer && !isInternalTransfer) {
      const cleanAfm = (selectedCustomer.afm || '').trim();
      if (!/^\d{9}$/.test(cleanAfm)) {
        this.selectedBridgeDocType.set(docType);
        this.selectedBridgeMovePurpose.set(movePurpose);
        this.autoPrintAfterCustomerSelect.set(true);
        alert(`Ο συναλλασσόμενος "${selectedCustomer.name}" δεν έχει έγκυρο 9-ψήφιο ΑΦΜ. Παρακαλώ συμπληρώστε το ΑΦΜ.`);
        this.showCustomerHubModal.set(true);
        return;
      }
    }

    // 2. Cart verification
    const cartItems = this.cart.items();
    if (!cartItems || cartItems.length === 0) {
      alert('Το καλάθι είναι άδειο. Προσθέστε προϊόντα πριν την αποστολή.');
      return;
    }

    // 3. Hand off basket directly to Maranth Invoice Pro
    this.sendBasketToMaranthHub(selectedCustomer, cartItems, docType, movePurpose);
  }

  public handleCustomerSelected(cust: Customer): void {
    this.activeCustomer.set(cust);
    this.cart.isIslandBuyer.set(
      Boolean((cust as any)?.isIslandCustomer || (cust as any)?.isIslandVat)
    );

    if (typeof (this.cart as any).setCustomer === 'function') {
      (this.cart as any).setCustomer(cust);
    }

    this.flashFeedback(`✔ Συνδέθηκε: ${cust.name}`, 'success');
    this.showCustomerHubModal.set(false);
    this.focusBarcodeInput();

    if (this.autoPrintAfterCustomerSelect()) {
      this.autoPrintAfterCustomerSelect.set(false);
      setTimeout(() => {
        this.printCurrentOrLastInvoice(
          this.selectedBridgeDocType(),
          this.selectedBridgeMovePurpose()
        );
      }, 150);
    }
  }

  public togglePriceTier(): void {
    const nextTier = this.cart.priceTier() === 'RETAIL' ? 'WHOLESALE' : 'RETAIL';
    this.cart.setPriceTier(nextTier);
    this.flashFeedback(
      nextTier === 'WHOLESALE'
        ? '🏢 Ενεργοποιήθηκε Τιμοκατάλογος Χονδρικής'
        : '🛒 Ενεργοποιήθηκε Τιμοκατάλογος Λιανικής',
      'info'
    );
    this.focusBarcodeInput();
  }

  public async handleInitialAdminSetup(payload: {
    pin: string;
    confirmPin: string;
    adminName: string;
  }): Promise<void> {
    this.pinError.set('');
    const res = await this.shiftService.setupInitialAdminPin(
      payload.pin,
      payload.confirmPin,
      payload.adminName
    );
    if (!res.success) {
      this.pinError.set(res.message);
      return;
    }
    this.flashFeedback(`✔ ${res.message}`, 'success');
    setTimeout(() => this.focusBarcodeInput(), 150);
  }

} 