export interface Category {
  id: string;
  name: string;
  tenantId?: string;
  sku?: string;
  icon?: string;
  count?: number;
}

export type MasterCategory = Category & { icon: string };

export interface Product {
  id?: string | number;
  barcode: string;
  name: string;
  price: number;           // Τιμή Λιανικής (με ΦΠΑ)
  wholesalePrice?: number; // Τιμή Χονδρικής (Καθαρή € χωρίς ΦΠΑ)
  costPrice?: number;
  purchasePrice?: number;
  vatRate: number;
  stockQuantity: number;
  stock?: number;
  categoryId: string;
  categoryName?: string;
  brand?: string;
  packageSize?: string;
  imageUrl?: string;
  image?: string;
  shelfLocation?: string;
  minStockWarning?: number;
  isActive?: boolean;
  createdAt?: string;
  expire?: string;
  statusDate?: string;
  isWeighted?: boolean;
  isPinned?: boolean;
  sku?: string;
  tenantId?: string;
  storeId?: string;
  updatedAt?: string;
  notes?: string;
  deletedAt?: string;
  islandVatRate?: number;
  excludeFromIslandVat?: boolean;
  _syncStatus?: 'synced' | 'dirty' | 'pending';
}