import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TenantConfigService } from '../../core/services/tenant-config.service';
import { FiscalSyncService } from '../../core/services/fiscal-sync.service';
import { FiscalMode, FiscalTransaction } from '../../core/models/fiscal.model';

@Component({
  selector: 'app-fiscal-settings',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div class="h-dvh w-full overflow-y-auto bg-slate-950 text-slate-100 p-3 sm:p-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] select-none">
      <div class="max-w-3xl mx-auto p-4 sm:p-6 space-y-5 sm:space-y-6 bg-slate-900/90 rounded-2xl sm:rounded-3xl border border-slate-800 shadow-2xl">
        
        <!-- Header -->
        <div class="border-b border-slate-800 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div class="min-w-0">
            <h2 class="text-base sm:text-xl font-black text-white tracking-tight">
              🧾 Φορολογική Σύνδεση (ΦΗΜ / ΥΠΑΗΕΣ / Α.1155)
            </h2>
            <p class="text-[11px] sm:text-xs font-mono text-slate-400 mt-1">
              Ρύθμιση έκδοσης παραστατικών &amp; διασύνδεσης με τερματικό κάρτας (EFT-POS)
            </p>
          </div>

          <a
            routerLink="/pos"
            class="h-10 px-4 rounded-xl text-xs font-extrabold bg-slate-800 text-slate-200 hover:bg-slate-700 active:scale-95 border border-slate-700 transition inline-flex items-center justify-center gap-1.5 shrink-0 self-start sm:self-auto"
          >
            <span>&larr; Επιστροφή στο Ταμείο</span>
          </a>
        </div>

        <!-- Mode Selector -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
          <button
            type="button"
            (click)="fiscalMode.set('NONE')"
            [class]="fiscalMode() === 'NONE'
              ? 'border-sky-500 bg-sky-950/60 text-sky-100 ring-2 ring-sky-500/30'
              : 'border-slate-800 bg-slate-950/70 hover:bg-slate-900 text-slate-300'"
            class="p-3.5 sm:p-4 rounded-2xl border text-left transition active:scale-[0.99] cursor-pointer"
          >
            <div class="font-extrabold text-sm">1. Χωρίς ΦΗΜ (Demo)</div>
            <div class="text-xs text-slate-400 mt-1">Εκπαίδευση ή μη φορολογικά δελτία</div>
          </button>

          <button
            type="button"
            (click)="fiscalMode.set('FHM')"
            [class]="fiscalMode() === 'FHM'
              ? 'border-sky-500 bg-sky-950/60 text-sky-100 ring-2 ring-sky-500/30'
              : 'border-slate-800 bg-slate-950/70 hover:bg-slate-900 text-slate-300'"
            class="p-3.5 sm:p-4 rounded-2xl border text-left transition active:scale-[0.99] cursor-pointer"
          >
            <div class="font-extrabold text-sm">2. Τοπικός ΦΗΜ (Bridge)</div>
            <div class="text-xs text-slate-400 mt-1">ΦΗΜΑΣ / Ταμειακή + συνδεδεμένο EFT-POS</div>
          </button>

          <button
            type="button"
            (click)="fiscalMode.set('PROVIDER')"
            [class]="fiscalMode() === 'PROVIDER'
              ? 'border-emerald-500 bg-emerald-950/60 text-emerald-100 ring-2 ring-emerald-500/30'
              : 'border-slate-800 bg-slate-950/70 hover:bg-slate-900 text-slate-300'"
            class="p-3.5 sm:p-4 rounded-2xl border text-left transition active:scale-[0.99] cursor-pointer"
          >
            <div class="font-extrabold text-sm">3. Πάροχος (ΥΠΑΗΕΣ)</div>
            <div class="text-xs text-slate-400 mt-1">Cloud σήμανση myDATA χωρίς ΦΗΜ</div>
          </button>
        </div>

        <!-- Local FHM Bridge Configuration -->
        @if (fiscalMode() === 'FHM') {
          <div class="p-3.5 sm:p-4 rounded-2xl bg-slate-950/90 border border-slate-800 space-y-3.5 sm:space-y-4">
            <div>
              <label class="block text-[11px] font-bold text-slate-400 uppercase mb-1.5">
                URL Τοπικού Bridge (issue.php / APK)
              </label>
              <input
                type="url"
                [(ngModel)]="fhmEndpoint"
                placeholder="http://127.0.0.1:18080/fhm/issue"
                class="w-full h-11 px-3.5 text-xs sm:text-sm font-mono bg-slate-900 text-slate-100 border border-slate-700 rounded-xl focus:outline-none focus:border-sky-500"
              />
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label class="block text-[11px] font-bold text-slate-400 uppercase mb-1.5">
                  Μορφή Αποστολής Δεδομένων
                </label>
                <select
                  [(ngModel)]="fhmPayloadFormat"
                  class="w-full h-11 px-3 text-xs sm:text-sm bg-slate-900 text-slate-100 border border-slate-700 rounded-xl focus:outline-none focus:border-sky-500 cursor-pointer"
                >
                  <option value="json">JSON Body (php://input — Προτεινόμενο)</option>
                  <option value="form">Form POST ($_POST['payload'])</option>
                </select>
              </div>

              <button
                type="button"
                (click)="testFhmConnection()"
                [disabled]="isPinging()"
                class="w-full h-11 px-4 text-xs sm:text-sm font-extrabold rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-sky-300 border border-sky-500/40 disabled:opacity-50 transition cursor-pointer"
              >
                {{ isPinging() ? '⏳ Έλεγχος σύνδεσης...' : '📡 Δοκιμή Σύνδεσης ΦΗΜ (Ping)' }}
              </button>
            </div>

            @if (pingStatus()) {
              <div
                [class]="pingStatus()!.ok
                  ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700/70'
                  : 'bg-rose-950/70 text-rose-300 border-rose-700/70'"
                class="p-3 rounded-xl border text-xs font-mono font-bold break-words"
              >
                {{ pingStatus()!.message }} ({{ pingStatus()!.latencyMs }} ms)
              </div>
            }
          </div>
        }

        <!-- Sticky Save Bar (Always visible on mobile & desktop even when Ping banner opens) -->
        <div class="sticky bottom-2 z-20 p-3 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-slate-700/80 shadow-xl flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
          <span class="text-xs font-mono font-bold text-emerald-400 text-center sm:text-left min-h-[18px]">
            {{ saveMessage() }}
          </span>
          <button
            type="button"
            (click)="saveSettings()"
            class="w-full sm:w-auto h-11 px-6 text-xs sm:text-sm font-black rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-95 text-white shadow-lg shadow-sky-950 transition cursor-pointer"
          >
            💾 Αποθήκευση Ρυθμίσεων
          </button>
        </div>

        <!-- Offline / Failed Fiscal Queue Viewer -->
        <div class="border-t border-slate-800 pt-5 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div>
              <h3 class="text-sm font-black text-slate-100">
                Ουρά Εκκρεμών Παραστατικών ({{ queuedItems().length }})
              </h3>
              <p class="text-[11px] sm:text-xs text-slate-400 mt-0.5">
                Αποδείξεις που απέτυχαν να σημειωθούν (π.χ. έλλειψη χαρτιού ή διακοπή δικτύου)
              </p>
            </div>
            <button
              type="button"
              (click)="retryAll()"
              [disabled]="fiscalSync.isFlushing() || queuedItems().length === 0"
              class="w-full sm:w-auto h-10 px-4 text-xs font-extrabold rounded-xl bg-amber-600 hover:bg-amber-500 active:scale-95 text-slate-950 disabled:opacity-40 disabled:pointer-events-none transition cursor-pointer shrink-0"
            >
              {{ fiscalSync.isFlushing() ? 'Αποστολή...' : '🔄 Επαναποστολή Όλων' }}
            </button>
          </div>

          @if (queuedItems().length === 0) {
            <div class="p-4 text-center text-xs font-mono text-slate-500 bg-slate-950/70 rounded-2xl border border-dashed border-slate-800">
              ✔ Κανένα εκκρεμές παραστατικό στην ουρά.
            </div>
          } @else {
            <div class="space-y-2">
              @for (item of queuedItems(); track item.localOrderId) {
                <div class="p-3 bg-slate-950/90 border border-slate-800 rounded-2xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs">
                  <div class="min-w-0">
                    <div class="font-bold text-slate-100 flex items-center flex-wrap gap-1.5">
                      <span>#{{ item.localOrderId }}</span>
                      <span>&bull;</span>
                      <span class="font-mono text-emerald-400">{{ item.totalGross | number:'1.2-2' }} €</span>
                      <span class="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 text-[10px] font-mono">
                        {{ item.fiscalMode }}
                      </span>
                    </div>
                    <div class="text-rose-400 mt-1 break-words">
                      {{ item.errorMessage || 'Αναμονή σήμανσης' }} (Προσπάθειες: {{ item.retryCount }})
                    </div>
                  </div>
                  @if (item.id) {
                    <button
                      type="button"
                      (click)="deleteItem(item.id)"
                      class="h-9 px-3 rounded-xl bg-rose-950/50 hover:bg-rose-900/70 text-rose-300 border border-rose-800/60 font-bold text-xs self-end sm:self-auto shrink-0 cursor-pointer"
                    >
                      🗑️ Διαγραφή
                    </button>
                  }
                </div>
              }
            </div>
          }
        </div>

      </div>
    </div>
  `,
})
export class FiscalSettingsComponent implements OnInit {
  private tenantConfig = inject(TenantConfigService);
  public fiscalSync = inject(FiscalSyncService);

  fiscalMode = signal<FiscalMode>('NONE');
  fhmEndpoint = 'http://127.0.0.1:18080/fhm/issue';
  fhmPayloadFormat: 'json' | 'form' = 'json';

  isPinging = signal(false);
  pingStatus = signal<{ ok: boolean; latencyMs: number; message: string } | null>(null);
  saveMessage = signal('');
  queuedItems = signal<FiscalTransaction[]>([]);

  async ngOnInit(): Promise<void> {
    const shop = this.tenantConfig.activeShop();
    const savedEndpoint = shop?.fhmEndpoint || '';

    this.fiscalMode.set(shop?.fiscalMode || 'NONE');
    this.fhmEndpoint =
      /^https?:\/\/[^/]+/.test(savedEndpoint) && !savedEndpoint.includes('http//')
        ? savedEndpoint
        : 'http://127.0.0.1:18080/fhm/issue';
    if (shop?.fhmPayloadFormat) this.fhmPayloadFormat = shop.fhmPayloadFormat;

    await this.loadQueue();
  }

  async testFhmConnection(): Promise<void> {
    this.isPinging.set(true);
    this.pingStatus.set(null);
    const res = await this.fiscalSync.pingLocalFhm(this.fhmEndpoint);
    this.pingStatus.set(res);
    this.isPinging.set(false);
  }

  async saveSettings(): Promise<void> {
    await this.tenantConfig.updateActiveShopDetails({
      fiscalMode: this.fiscalMode(),
      fhmEndpoint: this.fhmEndpoint.trim(),
      fhmPayloadFormat: this.fhmPayloadFormat,
    });
    this.saveMessage.set('✔ Αποθηκεύτηκε!');
    setTimeout(() => this.saveMessage.set(''), 3000);
  }

  async loadQueue(): Promise<void> {
    this.queuedItems.set(await this.fiscalSync.getQueuedItems());
  }

  async retryAll(): Promise<void> {
    await this.fiscalSync.flushQueue();
    await this.loadQueue();
  }

  async deleteItem(id: number): Promise<void> {
    await this.fiscalSync.removeQueuedItem(id);
    await this.loadQueue();
  }
}