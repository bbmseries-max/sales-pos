import { Routes } from '@angular/router';
import { PosComponent } from './features/pos/pos.component';
import { FiscalSettingsComponent } from './features/settings/fiscal-settings.component';import { InventoryComponent } from './features/inventory/inventory.component';
import { ShelfLabelsComponent } from './features/shelf-labels/shelf-labels.component';
import { ZReportComponent } from './features/z-report/z-report.component';
import { GoodsReceiptComponent } from './features/inventory/goods-receipt.component';
import { SpoilageLoggerComponent } from './features/inventory/spoilage-logger.component';
import { CatalogImporterComponent } from './features/inventory/catalog-importer.component';
export const routes: Routes = [
  { path: '', redirectTo: 'pos', pathMatch: 'full' },
  { path: 'pos', component: PosComponent },
  { path: 'inventory', component: InventoryComponent },
  { path: 'deliveries', component: GoodsReceiptComponent },
  { path: 'spoilage', component: SpoilageLoggerComponent },
  { path: 'import', component: CatalogImporterComponent },
  { path: 'labels', component: ShelfLabelsComponent },
  { path: 'z-report', component: ZReportComponent },
   { path: 'fiscal-settings', component: FiscalSettingsComponent,
    title: 'Φορολογική Σύνδεση (ΦΗΜ / myDATA)',
  }
];