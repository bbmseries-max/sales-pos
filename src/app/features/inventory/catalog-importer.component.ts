import { Component, signal, computed, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { CatalogImportService, ImportParsedRow } from '../../core/services/catalog-import.service';
import {
  LegacyMigrationService,
  MigrationSummary
} from '../../core/services/legacy-migration.service';
import { TenantConfigService } from '../../core/services/tenant-config.service';

@Component({
  selector: 'app-catalog-importer',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './catalog-importer.component.html'
})
export class CatalogImporterComponent implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private importService = inject(CatalogImportService);
  private migrationService = inject(LegacyMigrationService);
  public tenantConfig = inject(TenantConfigService);

  // Super-Admin Migration Gate (hidden by default for regular tenant stores)
  public isFirebaseMigrationUnlocked = signal<boolean>(false);

  // Active Tab ('CSV' | 'FIREBASE')
  public activeTab = signal<'CSV' | 'FIREBASE'>('CSV');

  // --- CSV / Excel Import State ---
  public rawText = signal<string>('');
  public parsedRows = signal<ImportParsedRow[]>([]);
  public importMode = signal<'UPSERT' | 'REPLACE'>('UPSERT');
  public isProcessing = signal<boolean>(false);
  public isDragOver = signal<boolean>(false);
  public statusMessage = signal<string>('');

  public validCount = computed(() => this.parsedRows().filter(r => r.isValid).length);
  public invalidCount = computed(() => this.parsedRows().filter(r => !r.isValid).length);

  // --- Firebase Legacy Migration State (blank source path by default for privacy) ---
  public sourceCollectionPath = signal<string>('');
  public sourceTenantField = signal<string>('');
  public sourceTenantValue = signal<string>('');
  public targetShopSlug = signal<string>(
    this.tenantConfig.activeShop()?.code || this.tenantConfig.activeShopCode() || ''
  );
  public recoverInactiveItems = signal<boolean>(true);
  public syncToLocalAfterMigrate = signal<boolean>(true);
  public isMigrating = signal<boolean>(false);
  public migrationSummary = signal<MigrationSummary | null>(null);

  ngOnInit(): void {
    const adminParam = this.route.snapshot.queryParamMap.get('adminMigrate');
    if (adminParam === '1' || adminParam === 'true') {
      this.isFirebaseMigrationUnlocked.set(true);
      this.activeTab.set('FIREBASE');
    }
  }

  public unlockSuperAdminMigration(): void {
    if (this.isFirebaseMigrationUnlocked()) {
      this.isFirebaseMigrationUnlocked.set(false);
      this.activeTab.set('CSV');
      this.sourceCollectionPath.set('');
      this.migrationSummary.set(null);
      return;
    }

    const code = prompt('Εισάγετε κωδικό Super-Admin για ξεκλείδωμα Firebase Migration:');
    if (!code) return;

    // Matches your super-admin unlock code or active shop code suffix
    if (code.trim() === '2435' || code.trim() === 'MARANTH-ADMIN') {
      this.isFirebaseMigrationUnlocked.set(true);
      this.activeTab.set('FIREBASE');
      this.statusMessage.set('🔓 Ξεκλειδώθηκε η λειτουργία Super-Admin Firebase Migration.');
    } else {
      this.statusMessage.set('⛔ Μη έγκυρος κωδικός Super-Admin.');
    }
  }

  public navigateTo(path: string): void {
    this.router.navigate([path]);
  }

  public switchTab(tab: 'CSV' | 'FIREBASE'): void {
    if (tab === 'FIREBASE' && !this.isFirebaseMigrationUnlocked()) return;
    this.activeTab.set(tab);
    this.statusMessage.set('');
  }

  // =========================================================
  // TAB 1: CSV / EXCEL IMPORT
  // =========================================================
  public async downloadSampleCsv(maxRows = 10): Promise<void> {
    const activeCode =
      this.tenantConfig.activeShop()?.code ||
      this.tenantConfig.activeShopCode() ||
      '';

    const csvContent = await this.importService.generateSampleCsv(activeCode, maxRows);

    // Prepend UTF-8 BOM (\uFEFF) so Microsoft Excel opens Greek letters without mojibake
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = Number.isFinite(maxRows)
      ? `maranth-pos-sample-${activeCode || 'store'}.csv`
      : `maranth-pos-catalog-${activeCode || 'store'}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  private readFile(file: File): void {
    const reader = new FileReader();
    reader.onload = (e) => {
      const buffer = e.target?.result as ArrayBuffer;
      if (!buffer) return;

      let content = '';
      try {
        // Strict UTF-8 check (throws if file is Windows-1253 / ISO-8859-7 Greek ANSI)
        content = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      } catch {
        // Fallback to Greek Windows-1253 encoding used by Greek Excel & ERPs
        content = new TextDecoder('windows-1253').decode(buffer);
      }

      // Strip UTF-8 BOM if present so first column header ('barcode') matches cleanly
      content = content.replace(/^\uFEFF/, '').replace(/\u0000/g, '');
      this.rawText.set(content);
      this.parseContent();
    };
    reader.readAsArrayBuffer(file);
  }

  public parseContent(): void {
    const text = this.rawText().trim();
    if (!text) {
      this.parsedRows.set([]);
      return;
    }
    const rows = this.importService.parseCsvText(text);
    this.parsedRows.set(rows);
    this.statusMessage.set(`Αναγνωρίστηκαν ${rows.length} γραμμές.`);
  }

  public onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input?.files && input.files[0]) {
      this.readFile(input.files[0]);
    }
  }

  public onFileDropped(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
    if (event.dataTransfer?.files && event.dataTransfer.files[0]) {
      this.readFile(event.dataTransfer.files[0]);
    }
  }

  public async executeImport(): Promise<void> {
    if (this.validCount() === 0 || this.isProcessing()) return;

    this.isProcessing.set(true);
    this.statusMessage.set('Εκτέλεση εισαγωγής στη βάση δεδομένων...');

    try {
      const result = await this.importService.commitImport(this.parsedRows(), this.importMode());
      this.statusMessage.set(`Επιτυχία! Προστέθηκαν: ${result.added}, Ενημερώθηκαν: ${result.updated}`);

      setTimeout(() => {
        this.router.navigate(['/pos']);
      }, 1500);
    } catch (err: any) {
      console.error('[CatalogImporter] Import failed:', err);
      this.statusMessage.set(`Σφάλμα κατά την εισαγωγή: ${err?.message || 'Άγνωστο σφάλμα'}`);
    } finally {
      this.isProcessing.set(false);
    }
  }

  // =========================================================
  // TAB 2: FIREBASE LEGACY MIGRATION (SUPER-ADMIN ONLY)
  // =========================================================
  public async runFirebaseDryRun(): Promise<void> {
    if (!this.isFirebaseMigrationUnlocked()) return;

    const src = this.sourceCollectionPath().trim();
    const target = this.targetShopSlug().trim();
    

    if (!src || !target) {
      this.statusMessage.set('⚠️ Συμπληρώστε τη διαδρομή πηγής Firebase (π.χ. products) και το Target Shop Slug.');
      return;
    }

    if (this.isMigrating()) return;
    this.isMigrating.set(true);
    this.statusMessage.set(`🔍 Ανάγνωση & προεπισκόπηση (Dry-Run) από "${src}"...`);

    try {
      const summary = await this.migrationService.previewMigrationFromFirestore(src, target, {
        sourceTenantField: this.sourceTenantField().trim() || undefined,
        sourceTenantValue: this.sourceTenantValue().trim() || undefined,
        recoverInactiveWithActiveStatus: this.recoverInactiveItems()
      });
      this.migrationSummary.set(summary);
      this.statusMessage.set(
        `✔ Dry-Run ολοκληρώθηκε: ${summary.readyCount} έτοιμα είδη από ${summary.totalSourceDocs} εγγραφές (καμία εγγραφή δεν τροποποιήθηκε ακόμη).`
      );
    } catch (err: any) {
      console.error('[CatalogImporter] Firebase Dry-Run failed:', err);
      this.statusMessage.set(`⛔ Σφάλμα Dry-Run: ${err?.message || 'Αποτυχία ανάγνωσης Firestore'}`);
    } finally {
      this.isMigrating.set(false);
    }
  }

  public async executeFirebaseMigration(): Promise<void> {
    if (!this.isFirebaseMigrationUnlocked()) return;

    const summary = this.migrationSummary();
    const target = this.targetShopSlug().trim();

    if (!summary || summary.readyCount === 0 || !target || this.isMigrating()) return;

    const confirmed = confirm(
      `Θέλετε να μεταφέρετε ${summary.readyCount} κανονικοποιημένα προϊόντα στο κατάστημα "/tenants/${target}/products";`
    );
    if (!confirmed) return;

    this.isMigrating.set(true);
    this.statusMessage.set(`⏳ Μετάπτωση ${summary.readyCount} προϊόντων στο /tenants/${target}/products...`);

    try {
      const activeShopCode = (this.tenantConfig.activeShop()?.code || '').trim();
      const shouldSyncLocal =
        this.syncToLocalAfterMigrate() && target.toLowerCase() === activeShopCode.toLowerCase();

      const writtenCount = await this.migrationService.executeMigration(
        summary.items,
        target,
        shouldSyncLocal
      );

      this.statusMessage.set(
        `✔ Επιτυχής μετάπτωση! Αποθηκεύτηκαν ${writtenCount} προϊόντα στο /tenants/${target}/products.`
      );
    } catch (err: any) {
      console.error('[CatalogImporter] Firebase migration failed:', err);
      this.statusMessage.set(`⛔ Σφάλμα κατά τη μετάπτωση: ${err?.message || 'Άγνωστο σφάλμα'}`);
    } finally {
      this.isMigrating.set(false);
    }
  }
}