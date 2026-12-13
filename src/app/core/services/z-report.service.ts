import { Injectable, inject, signal } from '@angular/core';
import { marketDb } from '../db/market-db';
import { TransactionRecord, MarketCompanyProfile, CashLog } from '../models';
import { ZReportAudit, VatSummaryTier } from '../models/z-report.model';
import { EscPosPrinterService } from './esc-pos-printer.service';
import { TenantConfigService } from './tenant-config.service';

@Injectable({ providedIn: 'root' })
export class ZReportService {
  private printerService = inject(EscPosPrinterService);
  private tenantConfig = inject(TenantConfigService);
  public currentZNumber = signal<number>(1);

  /**
   * Aggregates transactions from a given date (scoped to the active store) into a complete Z-Report model
   */
  public async generateDailyAudit(
    targetDate: Date = new Date(),
    openingFloat = 100.0,
    actualCountedCash = 0.0,
    manualCashIn = 0.0,
    manualCashOut = 0.0,
    cashierName = 'Ταμίας 01'
  ): Promise<ZReportAudit> {
    const startOfDay = new Date(targetDate);
    startOfDay.setHours(0, 0, 0, 0);

    const endOfDay = new Date(targetDate);
    endOfDay.setHours(23, 59, 59, 999);

    const activeShop = this.tenantConfig.activeShop();
    const activeStoreCode = activeShop?.code || '';

    // 1. Fetch transactions from Dexie DB scoped to active store
    const allTx: TransactionRecord[] = await marketDb.transactions.toArray();
    const storeTx = allTx.filter(tx => {
      const isCancelled = Boolean((tx as any).isCancelled || (tx as any).status === 'cancelled');
      if (isCancelled) return false;
      if (!activeStoreCode) return true;
      return !tx.storeId || tx.storeId === activeStoreCode;
    });

    const dayTx = storeTx.filter(tx => {
      const txTime = new Date(tx.timestamp).getTime();
      return txTime >= startOfDay.getTime() && txTime <= endOfDay.getTime();
    });

    let grossTurnover = 0;
    let netTurnover = 0;
    let totalTax = 0;
    let salesCash = 0;
    let salesCard = 0;
    let salesOther = 0;
    let refundCount = 0;
    let refundTotal = 0;

    const vatAnalysis: Record<string, VatSummaryTier> = {
      '24': { rate: 24, net: 0, vat: 0, gross: 0 },
      '17': { rate: 17, net: 0, vat: 0, gross: 0 },
      '13': { rate: 13, net: 0, vat: 0, gross: 0 },
      '9': { rate: 9, net: 0, vat: 0, gross: 0 },
      '6': { rate: 6, net: 0, vat: 0, gross: 0 },
      '4': { rate: 4, net: 0, vat: 0, gross: 0 },
      '0': { rate: 0, net: 0, vat: 0, gross: 0 }
    };

    for (const tx of dayTx) {
      const gross = Number(tx.grandTotal) || 0;
      grossTurnover += gross;
      netTurnover += Number(tx.subtotal) || 0;
      totalTax += Number(tx.taxAmount) || 0;

      // Payment Method Breakdown (handles Cash, Card, Debit, and Split/Mixed)
      const methodRaw = String(tx.paymentMethod || 'Cash').toUpperCase();
      if (methodRaw === 'CASH') {
        salesCash += gross;
      } else if (methodRaw === 'CARD' || methodRaw === 'CARD_EFTPOS') {
        salesCard += gross;
      } else if (methodRaw === 'SPLIT' || methodRaw === 'MIXED') {
        const splitCash = Number(
          (tx as any).splitDetails?.cash ??
            (tx as any).splitCash ??
            Math.max(0, Number(tx.cashTendered || 0) - Number(tx.changeDue || 0))
        );
        const splitCard = Number(
          (tx as any).splitDetails?.card ??
            (tx as any).splitCard ??
            Math.max(0, Number((gross - splitCash).toFixed(2)))
        );
        salesCash += splitCash;
        salesCard += splitCard;
      } else {
        salesOther += gross;
      }

      // VAT Breakdown
      if (tx.vatBreakdown) {
        for (const [rateKey, data] of Object.entries(tx.vatBreakdown) as [
          string,
          { net: number; vat: number; gross: number }
        ][]) {
          const normalizedKey = String(parseFloat(rateKey) || 0);
          if (!vatAnalysis[normalizedKey]) {
            vatAnalysis[normalizedKey] = {
              rate: parseFloat(normalizedKey) || 0,
              net: 0,
              vat: 0,
              gross: 0
            };
          }
          vatAnalysis[normalizedKey].net = Number(
            (vatAnalysis[normalizedKey].net + (Number(data.net) || 0)).toFixed(2)
          );
          vatAnalysis[normalizedKey].vat = Number(
            (vatAnalysis[normalizedKey].vat + (Number(data.vat) || 0)).toFixed(2)
          );
          vatAnalysis[normalizedKey].gross = Number(
            (vatAnalysis[normalizedKey].gross + (Number(data.gross) || 0)).toFixed(2)
          );
        }
      }

      // Refunds
      for (const item of tx.items || []) {
        if (item.isRefund) {
          refundCount++;
          refundTotal += Math.abs(Number(item.lineTotal ?? ((item.product?.price || 0) * item.quantity)));
        }
      }
    }

    // 2. Fetch logged drawer movements from Dexie DB scoped to active store
    const allCashLogs: CashLog[] = await marketDb.cashLogs.toArray();
    const dayCashLogs = allCashLogs.filter(log => {
      const logTime = new Date(log.timestamp).getTime();
      const matchDate = logTime >= startOfDay.getTime() && logTime <= endOfDay.getTime();
      const matchStore = !activeStoreCode || !(log as any).storeId || (log as any).storeId === activeStoreCode;
      return matchDate && matchStore;
    });

    let totalCashIn = manualCashIn;
    let totalCashOut = manualCashOut;

    for (const log of dayCashLogs) {
      if (log.type === 'IN' || (log.type as string) === 'FLOAT') {
        totalCashIn += Number(log.amount) || 0;
      } else {
        totalCashOut += Number(log.amount) || 0;
      }
    }

    // 3. Reconcile expected drawer cash & calculate variance
    const expectedDrawerCash = openingFloat + salesCash + totalCashIn - totalCashOut;
    const variance = actualCountedCash - expectedDrawerCash;
    const progressiveGrandTotal = storeTx.reduce((acc, curr) => acc + (Number(curr.grandTotal) || 0), 0);

    return {
      id: `Z-${Date.now().toString(36).toUpperCase()}`,
      zNumber: this.currentZNumber(),
      date: targetDate.toISOString().split('T')[0],
      openedAt: startOfDay.toISOString(),
      closedAt: new Date().toISOString(),
      cashierName,
      registerId: activeShop?.registerId || 'POS-01',
      transactionCount: dayTx.length,
      refundCount,
      refundTotal: Number(refundTotal.toFixed(2)),
      grossTurnover: Number(grossTurnover.toFixed(2)),
      netTurnover: Number(netTurnover.toFixed(2)),
      totalTax: Number(totalTax.toFixed(2)),
      progressiveGrandTotal: Number(progressiveGrandTotal.toFixed(2)),
      salesCash: Number(salesCash.toFixed(2)),
      salesCard: Number(salesCard.toFixed(2)),
      salesOther: Number(salesOther.toFixed(2)),
      openingFloat: Number(openingFloat.toFixed(2)),
      cashIn: Number(totalCashIn.toFixed(2)),
      cashOut: Number(totalCashOut.toFixed(2)),
      expectedDrawerCash: Number(expectedDrawerCash.toFixed(2)),
      actualCountedCash: Number(actualCountedCash.toFixed(2)),
      variance: Number(variance.toFixed(2)),
      vatAnalysis,
      status: 'DRAFT'
    };
  }

  /**
   * Generates ESC/POS Binary receipt stream for Z-Report
   */
  public buildEscPosZReport(z: ZReportAudit, company?: Partial<MarketCompanyProfile>): Uint8Array {
    const activeShop = (company || this.tenantConfig.activeShop() || {}) as Partial<MarketCompanyProfile>;
    const lineWidth = 42; // 80mm roll standard
    const buffer: number[] = [];

    const push = (...bytes: number[]) => buffer.push(...bytes);
    const pushText = (str: string) => {
      const asciiSafe = this.printerService.transliterateGreek(str);
      for (let i = 0; i < asciiSafe.length; i++) {
        const code = asciiSafe.charCodeAt(i);
        buffer.push(code <= 0xff ? code : 0x3f);
      }
    };
    const pushLine = (str: string) => {
      pushText(str);
      push(0x0a);
    };

    // ESC @ - Initialize
    push(0x1b, 0x40);

    // Header
    push(0x1b, 0x61, 0x01); // Center
    push(0x1b, 0x45, 0x01); // Bold ON
    pushLine((activeShop.storeName || activeShop.name || 'POS REGISTER').toUpperCase());
    push(0x1b, 0x45, 0x00);
    if (activeShop.afm) {
      pushLine(`AFM: ${activeShop.afm}${activeShop.doy ? ' - DOY: ' + activeShop.doy : ''}`);
    }
    pushLine('='.repeat(lineWidth));

    push(0x1b, 0x45, 0x01);
    push(0x1d, 0x21, 0x11); // Double size
    pushLine(`DELTIO "Z" AR. ${z.zNumber}`);
    push(0x1d, 0x21, 0x00);
    push(0x1b, 0x45, 0x00);
    pushLine('='.repeat(lineWidth));

    push(0x1b, 0x61, 0x00); // Left align
    pushLine(`HMEROMHNIA: ${new Date(z.closedAt).toLocaleDateString('el-GR')}`);
    pushLine(`ORA KLEISIMATOS: ${new Date(z.closedAt).toLocaleTimeString('el-GR')}`);
    pushLine(`TAMEIO: ${z.registerId}   XEIRISTIS: ${z.cashierName}`);
    pushLine(`SYNOLO APODEIXEON: ${z.transactionCount}`);
    pushLine('-'.repeat(lineWidth));

    const formatRow = (label: string, value: number) => {
      const valStr = `EUR ${value.toFixed(2)}`;
      const spaces = Math.max(1, lineWidth - label.length - valStr.length);
      return label + ' '.repeat(spaces) + valStr;
    };

    push(0x1b, 0x45, 0x01);
    pushLine(formatRow('AKATHARISTOS TZIRAS (GROSS):', z.grossTurnover));
    pushLine(formatRow('KATHAROS TZIRAS (NET):', z.netTurnover));
    pushLine(formatRow('SYNOLO F.P.A. (VAT):', z.totalTax));
    push(0x1b, 0x45, 0x00);

    pushLine('-'.repeat(lineWidth));
    pushLine('ANALYSIS PLIROMON');
    pushLine(formatRow('  METRHTA (CASH):', z.salesCash));
    pushLine(formatRow('  KARTES (CARD / POS):', z.salesCard));
    if (z.salesOther > 0) pushLine(formatRow('  LOIPA (OTHER):', z.salesOther));

    pushLine('='.repeat(lineWidth));
    pushLine('ANALYSIS F.P.A.');
    pushLine('SYNT.     KATHARI     F.P.A.      SYNOLO');
    pushLine('-'.repeat(lineWidth));

    const sortedBuckets = Object.values(z.vatAnalysis).sort((a, b) => b.rate - a.rate);
    for (const v of sortedBuckets) {
      if (v.gross !== 0) {
        const rStr = `${v.rate}%`.padEnd(8, ' ');
        const netStr = v.net.toFixed(2).padStart(8, ' ');
        const vatStr = v.vat.toFixed(2).padStart(8, ' ');
        const grsStr = v.gross.toFixed(2).padStart(10, ' ');
        pushLine(`${rStr}  ${netStr}  ${vatStr}  ${grsStr}`);
      }
    }

    pushLine('='.repeat(lineWidth));
    pushLine('TAMEIAKO ISOLOGIO (CASH RECONCILIATION)');
    pushLine(formatRow('  ARXIKO TAMEIO (FLOAT):', z.openingFloat));
    pushLine(formatRow('  EISPRAXEIS METRITON:', z.salesCash));
    if (z.cashIn > 0) pushLine(formatRow('  EISROES (+):', z.cashIn));
    if (z.cashOut > 0) pushLine(formatRow('  EKROES (-):', z.cashOut));
    pushLine('-'.repeat(lineWidth));
    pushLine(formatRow('  ANAMENOMENO TAMEIO:', z.expectedDrawerCash));
    pushLine(formatRow('  KATAMETRHMENO TAMEIO:', z.actualCountedCash));

    push(0x1b, 0x45, 0x01);
    const varLabel = z.variance >= 0 ? '  PLEONASMA (+):' : '  ELLEIMMA (-):';
    pushLine(formatRow(varLabel, Math.abs(z.variance)));
    push(0x1b, 0x45, 0x00);

    pushLine('='.repeat(lineWidth));
    push(0x1b, 0x61, 0x01);
    pushLine(`GENIKO PROODEYTIKO SYNOLO: EUR ${z.progressiveGrandTotal.toFixed(2)}`);
    pushLine('TELOS HMERISIOY DELTIOY "Z"');

    // Feed & Full Cut
    push(0x0a, 0x0a, 0x0a, 0x0a);
    push(0x1d, 0x56, 0x42, 0x00);

    return new Uint8Array(buffer);
  }
}