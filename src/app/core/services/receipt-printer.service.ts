import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import QRCode from 'qrcode';
import { TenantConfigService } from './tenant-config.service';
import { EscPosPrinterService } from './esc-pos-printer.service';
import { StoreHardwareSettings, MarketCompanyProfile } from '../models';

@Injectable({
  providedIn: 'root',
})
export class ReceiptPrinterService {
  private tenantConfig = inject(TenantConfigService);
  private escPosBridge = inject(EscPosPrinterService);

  /**
   * Main entry point: Prints receipt using the active store's configured driver
   */
  public async printReceipt(tx: any): Promise<void> {
    const shop =
      (this.tenantConfig.activeShop() as MarketCompanyProfile) ||
      ({} as MarketCompanyProfile);

    const settings: StoreHardwareSettings = shop.hardwareSettings || {
      printerDriver: 'browser',
      paperWidth: '58mm',
      autoPrintReceipt: true,
      printMyDataQr: true,
      footerNote: 'Ευχαριστούμε για την προτίμηση!',
    };

    switch (settings.printerDriver) {
      case 'escpos-usb':
      case 'escpos-bridge' as any:
        await this.printViaEscPosBridge(tx, shop);
        break;

      case 'escpos-bluetooth':
        await this.printViaEscPosBluetooth(tx, shop, settings);
        break;

      case 'browser':
      default:
        await this.printViaBrowser(tx, shop, settings);
        break;
    }
  }

  /**
   * Driver 1: Universal HTML / Window Print (58mm & 80mm thermal rolls)
   */
  private async printViaBrowser(
    tx: any,
    shop: MarketCompanyProfile,
    settings: StoreHardwareSettings
  ): Promise<void> {
    const isNonFiscal = tx.fiscalMode === 'NONE';
    const mark = tx.mark || tx.mydataMark || '';
    const uid = tx.uid || tx.mydataUid || '';
    const signature = tx.signature || tx.fhmSignature || '';
    const isFiscalized =
      !isNonFiscal && Boolean(mark || signature || tx.status === 'completed');

    const qrTargetUrl = tx.qrUrl || tx.mydataQrUrl || '';
    let qrDataUrl = '';

    const qrDimensions = settings.paperWidth === '80mm' ? 140 : 110;
    const printWidth = settings.paperWidth === '80mm' ? '72mm' : '48mm';

    if (settings.printMyDataQr && isFiscalized && qrTargetUrl) {
      try {
        qrDataUrl = await QRCode.toDataURL(qrTargetUrl, {
          width: qrDimensions,
          margin: 1,
          errorCorrectionLevel: 'M',
        });
      } catch (err) {
        console.error('[Printer] QR Generation failed:', err);
      }
    }

    const itemsHtml = (tx.items || [])
      .map(
        (it: any) => `
      <div style="display:flex; justify-content:space-between; font-size:11px; margin: 2px 0;">
        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:65%;">
          ${it.quantity}x ${(it.name || '').substring(0, 22)}
        </span>
        <span>€${(Number(it.price || 0) * Number(it.quantity || 1)).toFixed(2)}</span>
      </div>
    `
      )
      .join('');

    const vatHtml = (tx.vatAmounts || [])
      .map(
        (v: any) => `
      <div style="display:flex; justify-content:space-between; font-size:9px; color:#333;">
        <span>ΦΠΑ ${v.rate}% (Καθ: €${Number(v.net).toFixed(2)})</span>
        <span>€${Number(v.vat).toFixed(2)}</span>
      </div>
    `
      )
      .join('');

    const grandTotalNum = Number(tx.grandTotal || tx.totalGross || 0);
    const payMethodRaw = String(tx.paymentMethod || 'CASH').toUpperCase();
    const isMixedPayment = payMethodRaw === 'MIXED' || payMethodRaw === 'SPLIT';

    const splitCashNum = Number(
      tx.splitDetails?.cash ?? tx.splitCash ?? tx.cashTendered ?? 0
    );
    const splitCardNum = Number(
      tx.splitDetails?.card ??
        tx.splitCard ??
        Math.max(0, Number((grandTotalNum - splitCashNum).toFixed(2)))
    );

    const paymentLabel =
      payMethodRaw === 'CASH'
        ? 'Μετρητά'
        : isMixedPayment
        ? 'Μικτή Πληρωμή'
        : 'Κάρτα (EFT-POS)';

    const paymentBreakdownHtml = isMixedPayment
      ? `
        <div style="font-size:10px; font-weight:bold; margin-top:2px;">Μικτή Πληρωμή:</div>
        <div class="flex-between" style="font-size:10px; padding-left:6px;">
          <span>&bull; Μετρητά:</span>
          <span>€${splitCashNum.toFixed(2)}</span>
        </div>
        <div class="flex-between" style="font-size:10px; padding-left:6px;">
          <span>&bull; Κάρτα (POS):</span>
          <span>€${splitCardNum.toFixed(2)}</span>
        </div>
      `
      : `
        <div class="flex-between" style="font-size:10px;">
          <span>${paymentLabel}:</span>
          <span>€${Number(tx.cashTendered || grandTotalNum).toFixed(2)}</span>
        </div>
      `;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.bottom = '0';
    iframe.style.right = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = 'none';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) return;

    doc.open();
    doc.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <style>
            @page { margin: 0; }
            body {
              width: ${printWidth};
              margin: 0;
              padding: 2mm;
              font-family: 'Courier New', Courier, monospace;
              color: #000;
              background: #fff;
              -webkit-print-color-adjust: exact;
            }
            .dashed { border-top: 1px dashed #000; margin: 4px 0; }
            .center { text-align: center; }
            .flex-between { display: flex; justify-content: space-between; }
            .badge-box {
              border: 1px solid #000;
              padding: 3px;
              margin: 4px 0;
              text-align: center;
              font-weight: bold;
            }
          </style>
        </head>
        <body>
          <div class="center" style="font-weight:bold; font-size:12px; text-transform:uppercase;">
            ${shop.storeName || shop.name || 'MARANTH POS'}
          </div>
          <div class="center" style="font-size:10px;">ΑΦΜ: ${shop.afm || '-'} &bull; ΔΟΥ: ${shop.doy || '-'}</div>
          <div class="center" style="font-size:9px;">${shop.address || ''}</div>

          <div class="dashed"></div>

          ${
            isFiscalized
              ? `
            <div class="center" style="font-size:11px; font-weight:bold; letter-spacing:0.5px;">
              ΑΠΟΔΕΙΞΗ ΛΙΑΝΙΚΗΣ ΠΩΛΗΣΗΣ
            </div>
          `
              : isNonFiscal
              ? `
            <div class="badge-box">
              <div style="font-size:11px;">ΔΕΛΤΙΟ ΠΑΡΑΓΓΕΛΙΑΣ</div>
              <div style="font-size:8px; font-weight:normal;">(ΜΗ ΦΟΡΟΛΟΓΙΚΟ ΠΑΡΑΣΤΑΤΙΚΟ)</div>
            </div>
          `
              : `
            <div class="badge-box">
              <div style="font-size:11px;">ΔΕΛΤΙΟ ΠΑΡΑΓΓΕΛΙΑΣ</div>
              <div style="font-size:8px; font-weight:normal;">(ΕΚΚΡΕΜΕΙ ΣΗΜΑΝΣΗ - OFFLINE)</div>
            </div>
          `
          }

          <div class="flex-between" style="font-size:10px; margin-top:2px;">
            <span>Αρ: ${tx.localOrderId || tx.id}</span>
            <span>${new Date(tx.timestamp || Date.now()).toLocaleTimeString('el-GR', {
              hour: '2-digit',
              minute: '2-digit',
            })}</span>
          </div>
          <div style="font-size:10px;">Ταμίας: ${tx.cashierName || 'Admin'}</div>

          <div class="dashed"></div>

          ${itemsHtml}

          <div class="dashed"></div>

          <div class="flex-between" style="font-weight:bold; font-size:13px;">
            <span>ΣΥΝΟΛΟ:</span>
            <span>€${grandTotalNum.toFixed(2)}</span>
          </div>
          ${paymentBreakdownHtml}
          ${
            tx.changeDue
              ? `
            <div class="flex-between" style="font-size:10px;">
              <span>Ρέστα:</span>
              <span>€${Number(tx.changeDue).toFixed(2)}</span>
            </div>
          `
              : ''
          }
          ${
            tx.authCode || tx.terminalRrn
              ? `
            <div style="font-size:9px; margin-top:2px;">
              ${tx.authCode ? `AUTH: ${tx.authCode} ` : ''}${tx.terminalRrn ? `RRN: ${tx.terminalRrn}` : ''}
            </div>
          `
              : ''
          }

          ${
            vatHtml
              ? `
            <div class="dashed"></div>
            <div style="font-size:9px; font-weight:bold; margin-bottom:2px;">ΑΝΑΛΥΣΗ ΦΠΑ:</div>
            ${vatHtml}
          `
              : ''
          }

          ${
            !isNonFiscal && settings.printMyDataQr
              ? `
            <div class="dashed"></div>
            ${
              isFiscalized
                ? `
              <div class="center" style="font-size:9px; font-weight:bold;">
                ${tx.fiscalMode === 'FHM' ? 'ΦΟΡΟΛΟΓΙΚΗ ΣΗΜΑΝΣΗ ΦΗΜ' : 'AADE myDATA'}
              </div>
              ${signature ? `<div class="center" style="font-size:8px; word-break:break-all;">ΠΑΗΨΣ: ${signature}</div>` : ''}
              ${mark ? `<div class="center" style="font-size:9px; word-break:break-all;">MARK: ${mark}</div>` : ''}
              ${uid ? `<div class="center" style="font-size:8px; word-break:break-all;">UID: ${uid}</div>` : ''}
              ${
                qrDataUrl
                  ? `
                <div class="center" style="margin-top:4px;">
                  <img src="${qrDataUrl}" style="width:${qrDimensions}px; height:${qrDimensions}px; display:inline-block;" />
                </div>
                <div class="center" style="font-size:8px; color:#444; margin-top:2px;">Έλεγχος εγκυρότητας μέσω Appodixi</div>
              `
                  : ''
              }
            `
                : `
              <div class="center" style="font-size:9px; padding:4px 0; color:#333;">
                *** OFFLINE ΚΑΤΑΧΩΡΗΣΗ ***<br/>
                Αποστολή στο myDATA / ΦΗΜ με την επαναφορά σύνδεσης.
              </div>
            `
            }
          `
              : ''
          }

          <div class="center" style="font-size:9px; margin-top:8px;">
            ${settings.footerNote || 'Ευχαριστούμε για την προτίμηση!'}
          </div>
        </body>
      </html>
    `);
    doc.close();

    iframe.onload = () => {
      setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } finally {
          setTimeout(() => {
            if (document.body.contains(iframe)) {
              document.body.removeChild(iframe);
            }
          }, 2000);
        }
      }, 150);
    };
  }

  /**
   * Driver 2: Silent Thermal ESC/POS via Local Bridge (127.0.0.1:18080)
   */
  /**
   * Driver 2: Silent Thermal ESC/POS via Local Bridge (127.0.0.1:18080)
   */
  private async printViaEscPosBridge(
    tx: any,
    shop: MarketCompanyProfile
  ): Promise<void> {
    const grandTotalNum = Number(tx.grandTotal || tx.totalGross || 0);
    const payMethodRaw = String(tx.paymentMethod || 'CASH').toUpperCase();
    const isMixedPayment = payMethodRaw === 'MIXED' || payMethodRaw === 'SPLIT';

    const splitCashNum = Number(
      tx.splitDetails?.cash ?? tx.splitCash ?? tx.cashTendered ?? 0
    );
    const splitCardNum = Number(
      tx.splitDetails?.card ??
        tx.splitCard ??
        (isMixedPayment
          ? Math.max(0, Number((grandTotalNum - splitCashNum).toFixed(2)))
          : payMethodRaw === 'CARD' || payMethodRaw === 'DEBIT'
          ? grandTotalNum
          : 0)
    );

    try {
      await firstValueFrom(
        this.escPosBridge.printReceipt({
          storeName: shop.storeName || shop.name || 'MARANTH POS',
          storeAfm: shop.afm,
          storeDoy: shop.doy,
          storeAddress: shop.address,
          receiptNumber: String(tx.localOrderId || tx.id || ''),
          date: new Date(tx.timestamp || Date.now()).toLocaleString('el-GR'),
          paymentMethod: tx.paymentMethod,
          cashTendered: isMixedPayment
            ? splitCashNum
            : Number(tx.cashTendered ?? (payMethodRaw === 'CASH' ? grandTotalNum : 0)),
          changeDue: Number(tx.changeDue || 0),
          splitCash: isMixedPayment ? splitCashNum : undefined,
          splitCard: isMixedPayment ? splitCardNum : undefined,
          splitDetails: isMixedPayment
            ? { cash: splitCashNum, card: splitCardNum }
            : undefined,
          authCode: tx.authCode,
          terminalRrn: tx.terminalRrn,
          items: (tx.items || []).map((it: any) => ({
            name: it.name,
            qty: Number(it.quantity || 1),
            price: Number(it.price || 0) * Number(it.quantity || 1),
            vatRate: it.vatRate,
          })),
          total: grandTotalNum,
          fiscalMode: tx.fiscalMode,
          signature: tx.signature || tx.fhmSignature,
          mark: tx.mark || tx.mydataMark,
          uid: tx.uid || tx.mydataUid,
          qrUrl: tx.qrUrl || tx.mydataQrUrl,
        } as any)
      );
    } catch (err) {
      console.warn('[ESC/POS Bridge] Offline or unreachable, falling back to browser print:', err);
      const settings = shop.hardwareSettings || {
        printerDriver: 'browser',
        paperWidth: '58mm',
        autoPrintReceipt: true,
        printMyDataQr: true,
        footerNote: 'Ευχαριστούμε για την προτίμηση!',
      };
      await this.printViaBrowser(tx, shop, settings);
    }
  }

  /**
   * Driver 3: Direct Bluetooth ESC/POS
   */
  private async printViaEscPosBluetooth(
    tx: any,
    shop: MarketCompanyProfile,
    settings: StoreHardwareSettings
  ): Promise<void> {
    console.log('[Printer] Dispatching binary ESC/POS payload via Web Bluetooth...', tx.id);
    await this.printViaBrowser(tx, shop, settings);
  }
}