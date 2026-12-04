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
    <div class="min-h-screen bg-slate-100 p-4 sm:p-8">
      <div class="max-w-3xl mx-auto p-6 space-y-6 bg-white rounded-2xl border border-slate-200 shadow-sm">
        <!-- Header -->
        <div class="border-b border-slate-200 pb-4 flex items-center justify-between gap-4">
          <div>
            <h2 class="text-xl font-bold text-slate-900">Φορολογική Σύνδεση (ΦΗΜ / ΥΠΑΗΕΣ / Α.1155)</h2>
            <p class="text-xs text-slate-500 mt-1">
              Ρύθμιση τρόπου έκδοσης παραστατικών &amp; διασύνδεσης με τερματικό κάρτας (EFT-POS)
            </p>
          </div>

          <a
            routerLink="/"
            class="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-300 transition shrink-0"
          >
            &larr; Επιστροφή στο Ταμείο
          </a>
        </div>

        <!-- Mode Selector -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            (click)="fiscalMode.set('NONE')"
            [class]="fiscalMode() === 'NONE'
              ? 'border-sky-600 bg-sky-50 text-sky-900 ring-2 ring-sky-600/20'
              : 'border-slate-200 hover:bg-slate-50 text-slate-700'"
            class="p-4 rounded-xl border text-left transition"
          >
            <div class="font-bold text-sm">1. Χωρίς ΦΗΜ (Demo)</div>
            <div class="text-xs opacity-75 mt-1">Εκπαίδευση ή μη φορολογικά δελτία</div>
          </button>

          <button
            type="button"
            (click)="fiscalMode.set('FHM')"
            [class]="fiscalMode() === 'FHM'
              ? 'border-sky-600 bg-sky-50 text-sky-900 ring-2 ring-sky-600/20'
              : 'border-slate-200 hover:bg-slate-50 text-slate-700'"
            class="p-4 rounded-xl border text-left transition"
          >
            <div class="font-bold text-sm">2. Τοπικός ΦΗΜ (PHP)</div>
            <div class="text-xs opacity-75 mt-1">ΦΗΜΑΣ / Ταμειακή + συνδεδεμένο EFT-POS</div>
          </button>

          <button
            type="button"
            (click)="fiscalMode.set('PROVIDER')"
            [class]="fiscalMode() === 'PROVIDER'
              ? 'border-sky-600 bg-sky-50 text-sky-900 ring-2 ring-sky-600/20'
              : 'border-slate-200 hover:bg-slate-50 text-slate-700'"
            class="p-4 rounded-xl border text-left transition"
          >
            <div class="font-bold text-sm">3. Πάροχος (ΥΠΑΗΕΣ)</div>
            <div class="text-xs opacity-75 mt-1">Cloud σήμανση myDATA χωρίς ΦΗΜ</div>
          </button>
        </div>

        <!-- Local FHM Bridge Configuration -->
        @if (fiscalMode() === 'FHM') {
          <div class="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
            <div>
              <label class="block text-xs font-bold text-slate-700 uppercase mb-1">
                URL Τοπικού PHP Bridge (issue.php)
              </label>
              <input
                type="text"
                [(ngModel)]="fhmEndpoint"
                placeholder="http://127.0.0.1:18080/fhm/issue"
                class="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-600"
              />
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div>
                <label class="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Μορφή Αποστολής Δεδομένων
                </label>
                <select
                  [(ngModel)]="fhmPayloadFormat"
                  class="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  <option value="json">JSON Body (php://input — Προτεινόμενο)</option>
                  <option value="form">Form POST ($_POST['payload'])</option>
                </select>
              </div>

              <button
                type="button"
                (click)="testFhmConnection()"
                [disabled]="isPinging()"
                class="px-4 py-2 text-sm font-bold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {{ isPinging() ? 'Έλεγχος...' : 'Δοκιμή Σύνδεσης ΦΗΜ (Ping)' }}
              </button>
            </div>

            @if (pingStatus()) {
              <div
                [class]="pingStatus()!.ok ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'"
                class="p-3 rounded-lg border text-xs font-medium"
              >
                {{ pingStatus()!.message }} ({{ pingStatus()!.latencyMs }} ms)
              </div>
            }
          </div>
        }

        <!-- Save Button -->
        <div class="flex items-center justify-between pt-2">
          <span class="text-xs font-bold text-emerald-700">{{ saveMessage() }}</span>
          <button
            type="button"
            (click)="saveSettings()"
            class="px-5 py-2.5 text-sm font-bold rounded-xl bg-sky-600 text-white hover:bg-sky-700 transition"
          >
            Αποθήκευση Ρυθμίσεων
          </button>
        </div>

        <!-- Offline / Failed Fiscal Queue Viewer -->
        <div class="border-t border-slate-200 pt-5 space-y-3">
          <div class="flex items-center justify-between">
            <div>
              <h3 class="text-sm font-bold text-slate-900">
                Ουρά Εκκρεμών Παραστατικών ({{ queuedItems().length }})
              </h3>
              <p class="text-xs text-slate-500">
                Αποδείξεις που απέτυχαν να σημειωθούν (π.χ. έλλειψη χαρτιού ή διακοπή δικτύου)
              </p>
            </div>
            <button
              type="button"
              (click)="retryAll()"
              [disabled]="fiscalSync.isFlushing() || queuedItems().length === 0"
              class="px-3 py-1.5 text-xs font-bold rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-40"
            >
              {{ fiscalSync.isFlushing() ? 'Αποστολή...' : 'Επαναποστολή Όλων' }}
            </button>
          </div>

          @if (queuedItems().length === 0) {
            <div class="p-4 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-200">
              Κανένα εκκρεμές παραστατικό στην ουρά.
            </div>
          } @else {
            <div class="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
              @for (item of queuedItems(); track item.localOrderId) {
                <div class="p-3 bg-white flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div class="font-bold text-slate-900">
                      #{{ item.localOrderId }} &bull; {{ item.totalGross | number:'1.2-2' }} €
                      <span class="ml-1 px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono">
                        {{ item.fiscalMode }}
                      </span>
                    </div>
                    <div class="text-rose-600 mt-0.5">
                      {{ item.errorMessage || 'Αναμονή σήμανσης' }} (Προσπάθειες: {{ item.retryCount }})
                    </div>
                  </div>
                  @if (item.id) {
                    <button
                      type="button"
                      (click)="deleteItem(item.id)"
                      class="px-2.5 py-1 text-rose-700 hover:bg-rose-50 rounded font-medium"
                    >
                      Διαγραφή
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