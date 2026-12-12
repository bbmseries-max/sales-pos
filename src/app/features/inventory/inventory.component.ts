import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CashierShiftService } from '../../core/services/cashier-shift.service';
import { Router, RouterLinkActive, RouterLink } from '@angular/router';
import { EmployeeManagementModalComponent } from './components/employee-management-modal.component';
 import { marketDb } from '../../core/db/market-db';
import { MarketCatalogService } from '../../core/services/market-catalog.service';
import { TenantConfigService } from '../../core/services/tenant-config.service';
import { SyncService } from '../../core/services/sync.service';
import { 
  Product, 
  Category, 
  SUPERMARKET_DEPARTMENTS, 
  MasterCategory, 
  normalizeDateToInput,
  mapToIslandVat
} from '../../core/models/market.models';

export interface CategoryTab {
  id: string | number;
  name: string;
  count: number;
}

export type FilterTab = 'all' | 'low-stock' | 'expiring' | 'pinned';

@Component({
  selector: 'app-inventory',
  standalone: true,
  imports: [FormsModule,
    RouterLink,
    RouterLinkActive,
  EmployeeManagementModalComponent],
  templateUrl: './inventory.component.html'
})
export class InventoryComponent implements OnInit {
  public isLoading = signal<boolean>(false);
  public isSyncingCloud = signal<boolean>(false);
  public catalogService = inject(MarketCatalogService);
  public tenantConfig = inject(TenantConfigService);
  public syncService = inject(SyncService);
  private router = inject(Router);
  private shiftService = inject(CashierShiftService);
  public isEmployeeModalOpen = signal<boolean>(false);
  public isCategoryDrawerOpen = signal<boolean>(false);
  public isNavMenuOpen = signal<boolean>(false);

  public activeCategoryLabel = computed(() => {
    const id = this.selectedCategoryId();
    const found = this.categories().find(c => c.id === id);
    return found ? found.name : '📦 Όλα τα Είδη';
  });

  // Single Source of Truth for Departments
  public masterDepartments: MasterCategory[] = SUPERMARKET_DEPARTMENTS;

  // State Signals
  public allProducts = signal<Product[]>([]);
  public selectedTab = signal<FilterTab>('all');
  public selectedCategoryId = signal<string | number>('all');
  public searchQuery = signal<string>('');

  // Header Summary Counts
  public totalCount = signal<number>(0);
  public lowStockCount = signal<number>(0);
  public expiringCount = signal<number>(0);
  public pinnedCount = signal<number>(0);

  // Active editing item modal & feedback
  public editingProduct = signal<Product | null>(null);
  public feedbackMsg = signal<string | null>(null);
  public isLookingUpBarcode = signal<boolean>(false);

  public async downloadHubCatalog(): Promise<void> {
    if (this.isSyncingCloud()) return;

    const confirmSync = confirm('Θέλετε να κατεβάσετε τον πλήρη κατάλογο προϊόντων από το Maranth Hub;');
    if (!confirmSync) return;

    this.isSyncingCloud.set(true);
    this.showToast('Λήψη προϊόντων από το Cloud...');

    try {
      const count = await this.catalogService.syncFromCloud();
      await this.loadAllInventory();
      this.showToast(`Ολοκληρώθηκε! Φορτώθηκαν ${count} προϊόντα.`);
    } catch (err) {
      console.error('[Inventory] Cloud download failed:', err);
      this.showToast('Σφάλμα κατά τη λήψη από το Cloud.');
    } finally {
      this.isSyncingCloud.set(false);
    }
  }

  // 1. DYNAMIC CATEGORIES: Computes product counts per category tab
  public categories = computed(() => {
    const prods = this.allProducts();
    const countMap = new Map<string | number, number>();

    for (const p of prods) {
      let catId = p.categoryId || 'cat-pantry';
      if (catId === 'cat-Ζοοτροφές' || catId === 'cat-zootrofes') {
        catId = 'cat-pets';
      }
      countMap.set(catId, (countMap.get(catId) || 0) + 1);
    }

    const tabs: CategoryTab[] = [
      { id: 'all', name: '📦 Όλα τα Είδη', count: prods.length }
    ];

    for (const dept of SUPERMARKET_DEPARTMENTS) {
      const deptId = String(dept.id ?? 'cat-gen');
      tabs.push({
        id: deptId,
        name: `${dept.icon} ${dept.name}`,
        count: countMap.get(deptId) || 0
      });
    }

    return tabs;
  });

  // 2. FILTERED PRODUCTS: Reactive list for template rendering
  public products = computed<Product[]>(() => {
    let items = this.allProducts();
    const term = this.searchQuery().trim().toLowerCase();
    const catId = this.selectedCategoryId();
    const tab = this.selectedTab();

    // Search query filter
    if (term.length > 0) {
      items = items.filter(p =>
        (p.name && p.name.toLowerCase().includes(term)) ||
        (p.barcode && String(p.barcode).toLowerCase().includes(term)) ||
        (p.brand && p.brand.toLowerCase().includes(term)) ||
        (p.id && String(p.id).toLowerCase() === term)
      );
    }

    // Department category filter
    if (catId !== 'all') {
      items = items.filter(p => 
        p.categoryId === catId || 
        p.categoryName === catId || 
        (p.categoryName && `cat-${p.categoryName}` === catId)
      );
    }

    // Status tab filter
    if (tab === 'low-stock') {
      items = items.filter(p => (p.stockQuantity ?? 0) <= (p.minStockWarning ?? 5));
    } else if (tab === 'pinned') {
      items = items.filter(p => !!p.isPinned);
    } else if (tab === 'expiring') {
      items = items.filter(p => this.isProductExpired(p));
    }

    // Cap at 150 items for fast rendering on broad unfiltered lists
    if (!term && catId === 'all' && tab === 'all') {
      return items.slice(0, 150);
    }

    return items;
  });

  async ngOnInit(): Promise<void> {
    await this.loadAllInventory();
  }

  public isItemExpired(expireDate?: string | null): boolean {
    if (!expireDate) return false;
    return this.isProductExpired({ expire: expireDate } as Product);
  }

  /**
   * Loads inventory strictly isolated for the active tenant
   */
  public async loadAllInventory(): Promise<void> {
    try {
      this.isLoading.set(true);

      const rawItems = await marketDb.products.toArray();
      const currentShop = this.tenantConfig.activeShop();
      const activeCode = (currentShop?.code || 'mar-market').trim().toLowerCase();

      const storeItems = rawItems.filter(p => {
        const itemStore = (p.storeId || 'mar-market').trim().toLowerCase();
        const isLegacy = (!p.storeId || itemStore === 'shop-01') && activeCode === 'mar-market';
        const isMatch = itemStore === activeCode;
        const isActive = p.isActive !== false;

        return (isMatch || isLegacy) && isActive;
      });

      this.allProducts.set(storeItems);
      this.totalCount.set(storeItems.length);

      let low = 0;
      let exp = 0;
      let pin = 0;

      for (const p of storeItems) {
        if ((p.stockQuantity ?? 0) <= (p.minStockWarning ?? 5)) low++;
        if (this.isProductExpired(p)) exp++;
        if (p.isPinned) pin++;
      }

      this.lowStockCount.set(low);
      this.expiringCount.set(exp);
      this.pinnedCount.set(pin);

      console.log(`[Apothiki] Showing ${storeItems.length} products for store "${activeCode}".`);
    } catch (err) {
      console.error('[Apothiki] Error loading inventory:', err);
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Unified expiration checker — checks ONLY genuine expire/expireDate (never statusDate)
   */
  public isProductExpired(product: Product): boolean {
    const cleanDate = normalizeDateToInput(product.expire || (product as any).expireDate);
    if (!cleanDate) return false;

    const parts = cleanDate.split('-');
    const expDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return expDate <= today;
  }

  public onExpireDateChange(dateValue: string): void {
    const current = this.editingProduct();
    if (!current) return;

    const normalized = normalizeDateToInput(dateValue);

    this.editingProduct.set({
      ...current,
      expire: normalized,
      statusDate: undefined
    });
  }

  /**
   * One-click cleanup: wipes all mistaken expire & statusDate values locally in IndexedDB
   * and marks modified items dirty so SyncService clears them in Firestore.
   */
  public async clearAllMistakenExpiryDates(): Promise<void> {
    const confirmed = confirm(
      'Θέλετε να καθαρίσετε όλες τις εσφαλμένες ημερομηνίες λήξης (από statusDate) σε όλα τα προϊόντα;'
    );
    if (!confirmed) return;

    this.isLoading.set(true);
    try {
      const now = new Date().toISOString();
      const all = await marketDb.products.toArray();
      const updatedList: Product[] = [];

      for (const p of all) {
        if (p.expire || p.statusDate || (p as any).expireDate) {
          updatedList.push({
            ...p,
            expire: undefined,
            statusDate: undefined,
            updatedAt: now,
            _syncStatus: 'dirty'
          });
        }
      }

      if (updatedList.length > 0) {
        await marketDb.products.bulkPut(updatedList);
      }

      await this.loadAllInventory();
      await this.catalogService.loadInitialCatalog();
      this.syncService.pushDeltaToHub().catch(console.error);
      this.showToast(`✔ Καθαρίστηκαν ${updatedList.length} προϊόντα από ημερομηνίες λήξης.`);
    } finally {
      this.isLoading.set(false);
    }
  }

  public onWeightedToggle(isWeighted: boolean): void {
  const current = this.editingProduct();
  if (!current) return;

  this.editingProduct.set({
    ...current,
    isWeighted: isWeighted
  });
}

  public onCategoryChange(newCatId: string): void {
    const current = this.editingProduct();
    if (!current) return;

    const found = this.masterDepartments.find(d => d.id === newCatId);
    this.editingProduct.set({
      ...current,
      categoryId: newCatId,
      categoryName: found ? found.name : 'Παντοπωλείο & Τρόφιμα'
    });
  }

  public setTab(tab: FilterTab): void {
    this.selectedTab.set(tab);
  }

  public selectCategory(catId: string | number): void {
    this.selectedCategoryId.set(catId);
  }

  public onSearchChange(term: string): void {
    this.searchQuery.set(term);
  }

  public async saveProductChanges(): Promise<void> {
    const item = this.editingProduct();
    if (!item) return;

    const cleanName = (item.name || '').trim();
    const cleanBarcode = (item.barcode || '').trim();
    if (!cleanName || !cleanBarcode) {
      this.showToast('⚠️ Συμπληρώστε υποχρεωτικά Barcode και Όνομα προϊόντος.');
      return;
    }

    const activeCode = this.tenantConfig.activeShop()?.code || 'mar-market';
    const qty = Number(item.stockQuantity ?? item.stock ?? 0);
    const cleanVat = Number(item.vatRate ?? 13);
    const excludeIsland = Boolean(item.excludeFromIslandVat);

    const updated: Product = {
      ...item,
      barcode: cleanBarcode,
      sku: item.sku || cleanBarcode,
      name: cleanName,
      vatRate: cleanVat,
      excludeFromIslandVat: excludeIsland,
      islandVatRate: excludeIsland ? undefined : item.islandVatRate,
      expire: normalizeDateToInput(item.expire),
      costPrice: item.costPrice != null ? Number(item.costPrice) : 0,
      purchasePrice: item.costPrice != null ? Number(item.costPrice) : 0,
      wholesalePrice:
        item.wholesalePrice != null && Number(item.wholesalePrice) > 0
          ? Number(item.wholesalePrice)
          : undefined,
      price: Number(item.price || 0),
      stockQuantity: qty,
      stock: qty,
      isWeighted: Boolean(item.isWeighted),
      storeId: item.storeId || activeCode,
      updatedAt: new Date().toISOString(),
      _syncStatus: 'dirty'
    };

    await marketDb.products.put(updated);
    this.closeEditModal();
    await this.loadAllInventory();
    await this.catalogService.loadInitialCatalog();

    this.syncService.pushDeltaToHub().catch(console.error);
    this.showToast(`Ενημερώθηκε: "${updated.name}"`);
  }

  public getPreviewIslandVat(vatRate: number | undefined, exclude?: boolean): number {
  const base = Number(vatRate ?? 13);
  return exclude ? base : mapToIslandVat(base);
}

  public async updateInlineStock(product: Product, delta: number): Promise<void> {
    const current = product.stockQuantity ?? 0;
    const newQty = Math.max(0, parseFloat((current + delta).toFixed(3)));

    const updated: Product = {
      ...product,
      stockQuantity: newQty,
      updatedAt: new Date().toISOString(),
      _syncStatus: 'dirty'
    };

    await marketDb.products.put(updated);
    await this.loadAllInventory();
    await this.catalogService.loadInitialCatalog();

    this.syncService.pushDeltaToHub().catch(console.error);
  }

  public async togglePin(product: Product, event: Event): Promise<void> {
    event.stopPropagation();
    const newStatus = !product.isPinned;

    const updated: Product = {
      ...product,
      isPinned: newStatus,
      updatedAt: new Date().toISOString(),
      _syncStatus: 'dirty'
    };

    await marketDb.products.put(updated);
    await this.loadAllInventory();
    this.syncService.pushDeltaToHub().catch(console.error);
    this.showToast(newStatus ? `Καρφιτσώθηκε: "${product.name}"` : `Ξεκαρφιτσώθηκε: "${product.name}"`);
  }

  public async softDeleteProduct(product: Product): Promise<void> {
    const targetKey = product.id ?? product.barcode;
    if (!targetKey) return;

    const confirmed = confirm(`Θέλετε να απενεργοποιήσετε το είδος "${product.name}";`);
    if (!confirmed) return;

    this.closeEditModal();

    const updated: Product = {
      ...product,
      isActive: false,
      deletedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      _syncStatus: 'dirty'
    };

    await marketDb.products.put(updated);
    await this.loadAllInventory();
    await this.catalogService.loadInitialCatalog();
    this.syncService.pushDeltaToHub().catch(console.error);
    this.showToast(`Το προϊόν "${product.name}" τέθηκε σε αρχειοθέτηση.`);
  }

  public async restoreProduct(product: Product): Promise<void> {
    const updated: Product = {
      ...product,
      isActive: true,
      deletedAt: undefined,
      updatedAt: new Date().toISOString(),
      _syncStatus: 'dirty'
    };

    await marketDb.products.put(updated);
    await this.loadAllInventory();
    await this.catalogService.loadInitialCatalog();
    this.syncService.pushDeltaToHub().catch(console.error);
    this.showToast(`Το προϊόν "${product.name}" επανήλθε σε ενεργή κατάσταση.`);
  }

  public async promptRenameCategory(cat: Category | CategoryTab): Promise<void> {
    const newName = prompt(`Εισάγετε νέο όνομα για την κατηγορία:`, cat.name);
    if (newName && newName.trim() !== '') {
      await this.catalogService.updateCategoryName(String(cat.id), newName.trim());
      await this.loadAllInventory();
      this.showToast(`Η κατηγορία μετονομάστηκε σε "${newName.trim()}"`);
    }
  }

  public getCategoryName(categoryId?: string, categoryName?: string): string {
    if (categoryName && categoryName.trim() !== '') return categoryName;
    return this.catalogService.getCategoryName(categoryId);
  }

  public openEditModal(product: Product): void {
    this.editingProduct.set({ ...product });
  }

  public closeEditModal(): void {
    this.editingProduct.set(null);
  }

  public navigateToImport(): void {
    const currentCashier = this.shiftService.currentCashier();
const isAdmin = currentCashier?.role === 'ADMIN';

if (!isAdmin) {
  // Show warning / block action
  alert('Απαιτούνται δικαιώματα διαχειριστή καταστήματος.');
  return;
}
    this.router.navigate(['/import']);
  }

  public navigateToPos(): void {
    this.router.navigate(['/']);
  }

  public onImageError(event: Event): void {
    const img = event.target as HTMLImageElement;
    img.src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="%23475569" stroke-width="1.5"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2" stroke="%2310b981"/></svg>';
  }

  private showToast(msg: string): void {
    this.feedbackMsg.set(msg);
    setTimeout(() => this.feedbackMsg.set(null), 2500);
  }

  public openNewProductModal(prefillBarcode = ''): void {
    const activeCode = this.tenantConfig.activeShop()?.code || 'mar-market';
    const cleanBarcode = prefillBarcode.trim();
    const isWeighted = /^2[89]\d{11}$/.test(cleanBarcode);

    this.editingProduct.set({
      id: `PROD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6)}`,
      barcode: cleanBarcode,
      sku: cleanBarcode,
      name: '',
      price: 0,
      costPrice: 0,
      purchasePrice: 0,
      vatRate: 13,
      stockQuantity: 1,
      stock: 1,
      categoryId: 'cat-pantry',
      categoryName: 'Παντοπωλείο & Τρόφιμα',
      isWeighted,
      isActive: true,
      storeId: activeCode
    });

    if (cleanBarcode.length >= 8) {
      this.lookupBarcodeForModal(cleanBarcode);
    }
  }

  public async lookupBarcodeForModal(barcode: string): Promise<void> {
    const clean = (barcode || '').trim();
    if (clean.length < 6 || this.isLookingUpBarcode()) return;

    // 1. Check if barcode already exists in this store to prevent accidental duplicates
    const existing = this.allProducts().find(p => String(p.barcode).trim() === clean);
    if (existing && existing.id !== this.editingProduct()?.id) {
      this.editingProduct.set({ ...existing });
      this.showToast(`Το barcode υπάρχει ήδη — άνοιξε για επεξεργασία: "${existing.name}"`);
      return;
    }

    // 2. Query Open Food Facts for Greek/EU product metadata
    this.isLookingUpBarcode.set(true);
    try {
      const match = await this.catalogService.fetchFromOpenFoodFacts(clean);
      const current = this.editingProduct();
      if (match && current) {
        this.editingProduct.set({
          ...current,
          barcode: clean,
          sku: clean,
          name: current.name?.trim() ? current.name : match.name,
          brand: current.brand || match.brand,
          categoryId: match.categoryId,
          categoryName: match.categoryName,
          vatRate: match.suggestedVatRate,
          imageUrl: current.imageUrl || match.imageUrl,
          image: current.image || match.imageUrl
        });
        this.showToast(`✔ Βρέθηκε στο Open Food Facts: "${match.name}"`);
      }
    } finally {
      this.isLookingUpBarcode.set(false);
    }
  }
}