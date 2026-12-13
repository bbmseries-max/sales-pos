import { Injectable, inject, signal, OnDestroy } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { FiscalTransaction, FiscalMode } from '../models/fiscal.model';
import { TenantConfigService } from './tenant-config.service';

export interface LocalFhmResponse {
  success?: boolean;
  signature?: string; // ΦΗΜ ΠΑΗΨΣ
  pahps?: string;     // Alternative PHP key name
  mark?: string;
  uid?: string;
  qrUrl?: string;
  error?: string;
}

/**
 * Maps Greek VAT percentages (Mainland 24/13/6% & Island 17/9/4% & 0%)
 * to official AADE myDATA / ΦΗΜ Bridge vatCategory codes (1..7).
 */
export function resolveAadeVatCategory(rate: number): number {
  const r = Number(rate) || 0;
  if (r === 24) return 1;
  if (r === 13) return 2;
  if (r === 6) return 3;
  if (r === 17) return 4;
  if (r === 9) return 5;
  if (r === 4) return 6;
  return 7; // 0% / Exempt
}

@Injectable({
  providedIn: 'root',
})
export class FiscalSyncService implements OnDestroy {
  private http = inject(HttpClient);
  private tenantConfig = inject(TenantConfigService);

  public isOnline = signal<boolean>(navigator.onLine);
  public pendingCount = signal<number>(0);
  public isFlushing = signal<boolean>(false);

  private retryTimerId: ReturnType<typeof setInterval> | null = null;
  private readonly onOnlineHandler = () => {
    this.isOnline.set(true);
    this.flushQueue();
  };
  private readonly onOfflineHandler = () => {
    this.isOnline.set(false);
  };

  constructor() {
    this.refreshPendingCount();

    window.addEventListener('online', this.onOnlineHandler);
    window.addEventListener('offline', this.onOfflineHandler);

    // Retry local ΦΗΜ / offline queue every 30s if items are pending
    this.retryTimerId = setInterval(() => {
      if (this.pendingCount() > 0 && !this.isFlushing()) {
        this.flushQueue();
      }
    }, 30_000);
  }

  public ngOnDestroy(): void {
    window.removeEventListener('online', this.onOnlineHandler);
    window.removeEventListener('offline', this.onOfflineHandler);
    if (this.retryTimerId) {
      clearInterval(this.retryTimerId);
    }
  }

  /**
   * Enriches a FiscalTransaction with AADE vatCategory codes (1..7) and
   * normalized split payment / island VAT metadata for the local ΦΗΜ Bridge.
   */
  private buildBridgePayload(record: FiscalTransaction): Record<string, any> {
    const activeShop = this.tenantConfig.activeShop() as Record<string, any> | null | undefined;
    const isIsland = Boolean(
      (record as any).isIslandVatApplied ?? activeShop?.['isIslandVatRegime']
    );

    const normalizedItems = (record.items || []).map((item: any) => {
      const rate = Number(item.vatRate ?? item.vat ?? 24);
      return {
        ...item,
        vatRate: rate,
        vatCategory: resolveAadeVatCategory(rate),
      };
    });

    const normalizedVatAmounts = ((record as any).vatAmounts || []).map((bucket: any) => {
      const rate = Number(bucket.rate ?? 24);
      return {
        ...bucket,
        rate,
        vatCategory: resolveAadeVatCategory(rate),
      };
    });

    const grandTotal = Number((record as any).totalGross ?? (record as any).grandTotal ?? 0);
    const payRaw = String((record as any).paymentMethod || 'CASH').toUpperCase();
    const isMixed = payRaw === 'MIXED' || payRaw === 'SPLIT';

    const splitCash = Number(
      (record as any).splitDetails?.cash ??
        (record as any).splitCash ??
        (record as any).cashTendered ??
        0
    );
    const splitCard = Number(
      (record as any).splitDetails?.card ??
        (record as any).splitCard ??
        (isMixed ? Math.max(0, Number((grandTotal - splitCash).toFixed(2))) : 0)
    );

    return {
      ...record,
      storeCode: activeShop?.['code'] || (record as any).storeId || '',
      storeAfm: activeShop?.['afm'] || '',
      isIslandVatApplied: isIsland,
      items: normalizedItems,
      vatAmounts: normalizedVatAmounts,
      ...(isMixed
        ? {
            splitCash,
            splitCard,
            splitDetails: { cash: splitCash, card: splitCard },
          }
        : {}),
    };
  }

  /**
   * Primary entry point called when payment completes in the POS
   */
  public async processSale(
    transaction: Omit<FiscalTransaction, 'status' | 'retryCount'>
  ): Promise<FiscalTransaction> {
    const activeShop = this.tenantConfig.activeShop();
    const mode: FiscalMode = activeShop?.fiscalMode || 'NONE';

    const record: FiscalTransaction = {
      ...transaction,
      fiscalMode: mode,
      status: 'pending_fiscal',
      retryCount: 0,
    };

    // Case 0: Non-fiscal mode -> complete immediately without calling myDATA or ΦΗΜ
    if (mode === 'NONE') {
      record.status = 'completed';
      return record;
    }

    // Case A: Hardware ΦΗΜ (Works directly over local LAN/USB without internet)
    if (mode === 'FHM') {
      const endpoint = this.resolveEndpoint(activeShop?.fhmEndpoint);
      const payloadFormat = activeShop?.fhmPayloadFormat || 'json';

      try {
        const fhmResponse = await this.dispatchToLocalFhm(
          endpoint,
          record,
          payloadFormat
        );
        record.status = 'completed';
        record.qrUrl = fhmResponse.qrUrl ?? '';
        record.signature = fhmResponse.signature ?? fhmResponse.pahps ?? '';
        if (fhmResponse.mark) record.mark = fhmResponse.mark;
        if (fhmResponse.uid) record.uid = fhmResponse.uid;
        return record;
      } catch (err: unknown) {
        console.error('[ΦΗΜ Hardware Error]', err);
        record.errorMessage =
          err instanceof Error ? err.message : 'ΦΗΜ connection failed';
        await this.enqueue(record);
        return record;
      }
    }

    // Case B: Cloud Provider / myDATA API
    if (this.isOnline()) {
      try {
        const providerRes = await this.dispatchToProvider(record);
        record.status = 'completed';
        record.mark = providerRes.mark;
        record.uid = providerRes.uid;
        record.qrUrl = providerRes.qrUrl;
        return record;
      } catch (err) {
        console.warn('[Provider Offline/Error] Queuing for background sync', err);
        await this.enqueue(record);
        return record;
      }
    } else {
      await this.enqueue(record);
      return record;
    }
  }

  /** Quick diagnostic button for POS Settings */
  private resolveEndpoint(endpoint?: string): string {
    const candidate = (
      endpoint ||
      this.tenantConfig.activeShop()?.fhmEndpoint ||
      ''
    ).trim();

    if (/^https?:\/\/[^/]+/.test(candidate) && !candidate.includes('http//')) {
      return candidate;
    }
    return 'http://127.0.0.1:18080/fhm/issue';
  }

  public async pingLocalFhm(
    endpoint?: string
  ): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    const target = this.resolveEndpoint(endpoint);
    const start = performance.now();
    try {
      await firstValueFrom(
        this.http.get(`${target}?ping=1`, { responseType: 'text' }).pipe(timeout(3000))
      );
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        message: 'Ο τοπικός ΦΗΜ Bridge ανταποκρίνεται κανονικά.',
      };
    } catch (err: unknown) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        message:
          err instanceof Error
            ? `Αδυναμία σύνδεσης: ${err.message}`
            : 'Δεν βρέθηκε τοπικός ΦΗΜ Bridge',
      };
    }
  }

  private async dispatchToLocalFhm(
    endpoint: string,
    record: FiscalTransaction,
    format: 'json' | 'form' = 'json'
  ): Promise<LocalFhmResponse> {
    const bridgePayload = this.buildBridgePayload(record);

    if (format === 'form') {
      const body = new HttpParams().set('payload', JSON.stringify(bridgePayload));
      const headers = new HttpHeaders({
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      });
      const res = await firstValueFrom(
        this.http
          .post<LocalFhmResponse>(endpoint, body.toString(), { headers })
          .pipe(timeout(30000))
      );
      if (res?.success === false) {
        throw new Error(res.error || 'Ο ΦΗΜ απέρριψε τη σήμανση');
      }
      return res;
    }

    const res = await firstValueFrom(
      this.http.post<LocalFhmResponse>(endpoint, bridgePayload).pipe(timeout(30000))
    );
    if (res?.success === false) {
      throw new Error(res.error || 'Ο ΦΗΜ απέρριψε τη σήμανση');
    }
    return res;
  }

  private async dispatchToProvider(
    record: FiscalTransaction
  ): Promise<{ mark: string; uid: string; qrUrl: string }> {
    const bridgePayload = this.buildBridgePayload(record);
    return firstValueFrom(
      this.http
        .post<{ mark: string; uid: string; qrUrl: string }>(
          '/api/fiscal/issue-receipt',
          bridgePayload
        )
        .pipe(timeout(8000))
    );
  }

  private getDb(): any {
    return (window as any).activePosDb;
  }

  public async refreshPendingCount(): Promise<void> {
    const db = this.getDb();
    if (!db?.fiscalQueue) return;
    const count = await db.fiscalQueue
      .where('status')
      .anyOf(['pending_fiscal', 'failed'])
      .count();
    this.pendingCount.set(count);
  }

  public async getQueuedItems(): Promise<FiscalTransaction[]> {
    const db = this.getDb();
    if (!db?.fiscalQueue) return [];
    return db.fiscalQueue.where('status').anyOf(['pending_fiscal', 'failed']).toArray();
  }

  public async removeQueuedItem(id: number): Promise<void> {
    const db = this.getDb();
    if (!db?.fiscalQueue) return;
    await db.fiscalQueue.delete(id);
    await this.refreshPendingCount();
  }

  private async enqueue(record: FiscalTransaction): Promise<void> {
    const db = this.getDb();
    if (db?.fiscalQueue) {
      await db.fiscalQueue.put(record);
      await this.refreshPendingCount();
    }
  }

  public async flushQueue(): Promise<void> {
    if (this.isFlushing()) return;
    const db = this.getDb();
    if (!db?.fiscalQueue) return;

    this.isFlushing.set(true);
    try {
      const pending: FiscalTransaction[] = await db.fiscalQueue
        .where('status')
        .anyOf(['pending_fiscal', 'failed'])
        .toArray();

      const activeShop = this.tenantConfig.activeShop();
      const endpoint = this.resolveEndpoint(activeShop?.fhmEndpoint);
      const payloadFormat = activeShop?.fhmPayloadFormat || 'json';

      for (const item of pending) {
        try {
          if (item.fiscalMode === 'FHM') {
            const fhmRes = await this.dispatchToLocalFhm(endpoint, item, payloadFormat);
            item.status = 'completed';
            item.signature = fhmRes.signature ?? fhmRes.pahps ?? '';
            item.qrUrl = fhmRes.qrUrl ?? '';
            if (fhmRes.mark) item.mark = fhmRes.mark;
            if (fhmRes.uid) item.uid = fhmRes.uid;
          } else if (item.fiscalMode === 'PROVIDER') {
            if (!this.isOnline()) continue;
            const providerRes = await this.dispatchToProvider(item);
            item.status = 'completed';
            item.mark = providerRes.mark;
            item.uid = providerRes.uid;
            item.qrUrl = providerRes.qrUrl;
          }
          if (item.id != null) {
            await db.fiscalQueue.delete(item.id);
          }
        } catch (err: unknown) {
          item.retryCount = (item.retryCount || 0) + 1;
          item.status = 'failed';
          item.errorMessage = err instanceof Error ? err.message : 'Retry failed';
          await db.fiscalQueue.put(item);
        }
      }
    } finally {
      this.isFlushing.set(false);
      await this.refreshPendingCount();
    }
  }
}