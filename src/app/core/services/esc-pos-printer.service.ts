import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface ReceiptPrintData {
  storeName: string;
  storeAfm?: string;
  storeDoy?: string;
  storeAddress?: string;
  receiptNumber: string;
  date: string;
  paymentMethod?: 'CASH' | 'CARD_EFTPOS' | 'MIXED' | 'Split' | 'Cash' | 'Card';
  cashTendered?: number;
  changeDue?: number;
  splitCash?: number;
  splitCard?: number;
  splitDetails?: { cash: number; card: number };
  authCode?: string;
  terminalRrn?: string;
  items: Array<{ name: string; qty: number; price: number; vatRate?: number }>;
  total: number;
  // Fiscal fields returned by FiscalSyncService
  fiscalMode?: 'FHM' | 'PROVIDER' | 'NONE';
  signature?: string; // ΦΗΜ ΠΑΗΨΣ
  mark?: string;      // myDATA MARK
  uid?: string;       // myDATA UID
  qrUrl?: string;     // Verification QR URL
}

@Injectable({
  providedIn: 'root',
})
export class EscPosPrinterService {
  private http = inject(HttpClient);
  private readonly bridgeUrl = 'http://127.0.0.1:18080/api/printer/raw';
  private defaultPrinter = 'POS-58';

  private readonly ESC = '\x1B';
  private readonly GS = '\x1D';

  public openCashDrawer(): Observable<any> {
    const CMD_DRAWER_KICK = this.ESC + 'p' + '\x00' + '\x19' + '\x19';
    return this.sendRaw(CMD_DRAWER_KICK);
  }

  public printReceipt(receipt: ReceiptPrintData): Observable<any> {
    const CMD_INIT = this.ESC + '@';
    const CMD_ALIGN_CENTER = this.ESC + 'a' + '\x01';
    const CMD_ALIGN_LEFT = this.ESC + 'a' + '\x00';
    const CMD_PAPER_CUT = '\n\n\n\n' + this.GS + 'V' + '\x41' + '\x00';
    const CMD_DRAWER_KICK = this.ESC + 'p' + '\x00' + '\x19' + '\x19';

    let body = CMD_INIT + CMD_ALIGN_CENTER;
    body += '================================\n';
    body += `${this.transliterateGreek(receipt.storeName).toUpperCase()}\n`;
    if (receipt.storeAfm) {
      body += `AFM: ${receipt.storeAfm}${receipt.storeDoy ? ' - DOY: ' + this.transliterateGreek(receipt.storeDoy) : ''}\n`;
    }
    if (receipt.storeAddress) {
      body += `${this.transliterateGreek(receipt.storeAddress)}\n`;
    }
    body += '================================\n';
    body += CMD_ALIGN_LEFT;
    body += `Receipt #: ${receipt.receiptNumber}\n`;
    body += `Date:      ${receipt.date}\n`;
    if (receipt.paymentMethod) {
      body += `Payment:   ${receipt.paymentMethod}\n`;
    }
    body += '--------------------------------\n';

    receipt.items.forEach((item) => {
      const safeName = this.transliterateGreek(item.name).substring(0, 15);
      const line = `${item.qty}x ${safeName}`;
      const priceStr = `${item.price.toFixed(2)} EUR`;
      const spaces = 32 - (line.length + priceStr.length);
      body += `${line}${' '.repeat(Math.max(1, spaces))}${priceStr}\n`;
    });

    body += '--------------------------------\n';
    const totalStr = `${receipt.total.toFixed(2)} EUR`;
    const totalSpaces = 32 - ('TOTAL:'.length + totalStr.length);
    body += `TOTAL:${' '.repeat(Math.max(1, totalSpaces))}${totalStr}\n`;

    const payRaw = String(receipt.paymentMethod || 'CASH').toUpperCase();
    const isMixed = payRaw === 'MIXED' || payRaw === 'SPLIT';

    if (isMixed) {
      const cashPart = Number(
        receipt.splitDetails?.cash ?? receipt.splitCash ?? receipt.cashTendered ?? 0
      );
      const cardPart = Number(
        receipt.splitDetails?.card ??
          receipt.splitCard ??
          Math.max(0, Number((receipt.total - cashPart).toFixed(2)))
      );

      const cashStr = `${cashPart.toFixed(2)} EUR`;
      const cardStr = `${cardPart.toFixed(2)} EUR`;
      body += `  Metrhta:${' '.repeat(Math.max(1, 32 - 10 - cashStr.length))}${cashStr}\n`;
      body += `  Karta:${' '.repeat(Math.max(1, 32 - 8 - cardStr.length))}${cardStr}\n`;
    } else if (payRaw === 'CASH' && receipt.cashTendered && receipt.cashTendered > 0) {
      const tenderedStr = `${Number(receipt.cashTendered).toFixed(2)} EUR`;
      body += `Metrhta:${' '.repeat(Math.max(1, 32 - 8 - tenderedStr.length))}${tenderedStr}\n`;
    }

    if (receipt.changeDue && Number(receipt.changeDue) > 0) {
      const changeStr = `${Number(receipt.changeDue).toFixed(2)} EUR`;
      body += `Resta:${' '.repeat(Math.max(1, 32 - 6 - changeStr.length))}${changeStr}\n`;
    }

    body += '================================\n';

    // Card Authorization details (A.1155)
    if (receipt.authCode || receipt.terminalRrn) {
      if (receipt.authCode) body += `AUTH: ${receipt.authCode}\n`;
      if (receipt.terminalRrn) body += `RRN:  ${receipt.terminalRrn}\n`;
      body += '--------------------------------\n';
    }

    // Fiscal Signature / myDATA MARK & UID
    if (receipt.fiscalMode === 'NONE') {
      body += CMD_ALIGN_CENTER;
      body += '*** MH FOROLOGIKO DELTIO ***\n';
      body += CMD_ALIGN_LEFT;
    } else {
      if (receipt.signature) {
        body += `PAHPS: ${receipt.signature}\n`;
      }
      if (receipt.mark) {
        body += `MARK:  ${receipt.mark}\n`;
      }
      if (receipt.uid) {
        body += `UID:   ${receipt.uid}\n`;
      }
    }

    // Native ESC/POS QR Code for AADE / FHM verification
    if (receipt.qrUrl) {
      body += CMD_ALIGN_CENTER + '\n';
      body += this.buildEscPosQrCommand(receipt.qrUrl);
      body += '\n';
    }

    body += CMD_ALIGN_CENTER;
    body += 'Thank you for your visit!\n';
    body += CMD_PAPER_CUT;

    const isCardOnly =
      payRaw === 'CARD_EFTPOS' || payRaw === 'CARD' || payRaw === 'DEBIT';
    if (!isCardOnly) {
      body += CMD_DRAWER_KICK;
    }

    return this.sendRaw(body);
  }

  /**
   * Standard ESC/POS GS ( k QR code command (supported by Epson, Star, Xprinter, Posiflex, Citizen)
   */
  private buildEscPosQrCommand(url: string): string {
    const storeLen = url.length + 3;
    const pL = String.fromCharCode(storeLen & 0xff);
    const pH = String.fromCharCode((storeLen >> 8) & 0xff);

    const model = this.GS + '(k\x04\x00\x31\x41\x32\x00'; // Model 2
    const size = this.GS + '(k\x03\x00\x31\x43\x05';       // Module size 5
    const ecc = this.GS + '(k\x03\x00\x31\x45\x30';        // Error correction L
    const store = this.GS + `(k${pL}${pH}\x31\x50\x30` + url;
    const print = this.GS + '(k\x03\x00\x31\x51\x30';

    return model + size + ecc + store + print;
  }

  public printShiftReportHtml(shift: any, type: 'X' | 'Z'): void {
    const title = type === 'Z' ? 'DELTIO Z (KLEISIMO)' : 'DELTIO X (ENDIAMESO)';
    const text =
      `================================\n` +
      `         ${title}         \n` +
      `================================\n` +
      `Vardia:     ${shift.id || 'SHIFT-01'}\n` +
      `Tamias:     ${this.transliterateGreek(shift.cashierName || 'TAMIAS')}\n` +
      `Enarxi:     ${shift.openedAt || ''}\n` +
      `Synolo:     ${Number(shift.totalSales || 0).toFixed(2)} EUR\n` +
      `Metrhta:    ${Number(shift.cashTotal || 0).toFixed(2)} EUR\n` +
      `Karta:      ${Number(shift.cardTotal || 0).toFixed(2)} EUR\n` +
      `================================\n\n\n\n` +
      this.GS + 'V' + '\x41' + '\x00';

    this.sendRaw(text).subscribe({
      error: (err) => console.warn('[Bridge] Shift report print error:', err),
    });
  }

  public printHtmlThermalSlip(htmlSnippet: string): void {
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = htmlSnippet;
    const text =
      (tempDiv.textContent || tempDiv.innerText || '') +
      '\n\n\n\n' +
      this.GS +
      'V' +
      '\x41' +
      '\x00';
    this.sendRaw(text).subscribe({
      error: (err) => console.warn('[Bridge] Thermal slip print error:', err),
    });
  }

  public transliterateGreek(text: string): string {
    if (!text) return '';
    const map: Record<string, string> = {
      'Α': 'A', 'Β': 'B', 'Γ': 'G', 'Δ': 'D', 'Ε': 'E', 'Ζ': 'Z', 'Η': 'I', 'Θ': 'TH',
      'Ι': 'I', 'Κ': 'K', 'Λ': 'L', 'Μ': 'M', 'Ν': 'N', 'Ξ': 'X', 'Ο': 'O', 'Π': 'P',
      'Ρ': 'R', 'Σ': 'S', 'Τ': 'T', 'Υ': 'Y', 'Φ': 'F', 'Χ': 'CH', 'Ψ': 'PS', 'Ω': 'O',
      'α': 'a', 'β': 'b', 'γ': 'g', 'δ': 'd', 'ε': 'e', 'ζ': 'z', 'η': 'i', 'θ': 'th',
      'ι': 'i', 'κ': 'k', 'λ': 'l', 'μ': 'm', 'ν': 'n', 'ξ': 'x', 'ο': 'o', 'π': 'p',
      'ρ': 'r', 'σ': 's', 'ς': 's', 'τ': 't', 'υ': 'y', 'φ': 'f', 'χ': 'ch', 'ψ': 'ps', 'ω': 'o',
      'ά': 'a', 'έ': 'e', 'ή': 'i', 'ί': 'i', 'ό': 'o', 'ύ': 'y', 'ώ': 'o',
      'Ά': 'A', 'Έ': 'E', 'Ή': 'I', 'Ί': 'I', 'Ό': 'O', 'Ύ': 'Y', 'Ώ': 'O',
    };
    return text.split('').map((char) => map[char] || char).join('');
  }

  private sendRaw(rawText: string): Observable<any> {
    // Convert string to strict single-byte binary string (0x00-0xFF) so btoa() never throws on Greek/Unicode
    let binary = '';
    for (let i = 0; i < rawText.length; i++) {
      const code = rawText.charCodeAt(i);
      binary += String.fromCharCode(code <= 0xff ? code : 0x3f); // '?' fallback for unmapped >255 chars
    }
    const base64Data = btoa(binary);

    return this.http.post(this.bridgeUrl, {
      printer_name: this.defaultPrinter,
      data: base64Data,
    });
  }

  /**
   * Sanitizes accented Greek characters for standard ESC/POS 7-bit/8-bit code pages
   */
  public sanitizeGreek(str: string): string {
    if (!str) return '';
    const map: Record<string, string> = {
      'Ά': 'Α', 'Έ': 'Ε', 'Ή': 'Η', 'Ί': 'Ι', 'Ό': 'Ο', 'Ύ': 'Υ', 'Ώ': 'Ω',
      'Ϊ': 'Ι', 'Ϋ': 'Υ', 'ΐ': 'ι', 'ΰ': 'υ',
      'ά': 'α', 'έ': 'ε', 'ή': 'η', 'ί': 'ι', 'ό': 'ο', 'ύ': 'υ', 'ώ': 'ω',
    };
    return str.replace(/[ΆΈΉΊΌΎΏΪΫΐΰάέήίόύώ]/g, (m) => map[m] || m);
  }

  /**
   * Serial / Web Serial printing fallback (dispatches via local bridge if available or falls back to Web Serial)
   */
  public async printViaSerial(data: Uint8Array | number[]): Promise<boolean> {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    try {
      const res = await fetch('http://127.0.0.1:18080/print', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes as any,
      }).catch(() => null);

      if (res && res.ok) {
        return true;
      }

      if ('serial' in navigator) {
        const serial = (navigator as any).serial;
        const ports = await serial.getPorts();
        if (ports.length > 0) {
          const port = ports[0];
          await port.open({ baudRate: 9600 });
          const writer = port.writable.getWriter();
          await writer.write(bytes);
          writer.releaseLock();
          await port.close();
          return true;
        }
      }

      console.warn('[EscPosPrinter] No local bridge or active serial port found.');
      return false;
    } catch (err) {
      console.error('[EscPosPrinter] printViaSerial failed:', err);
      return false;
    }
  }

  /**
   * Builds an ESC/POS byte sequence for inventory spoilage slips
   */
  public buildEscPosSpoilageSlip(log: any): Uint8Array {
    const ESC = 0x1B;
    const GS = 0x1D;
    const LF = 0x0A;
    const bytes: number[] = [];

    const pushStr = (text: string) => {
      const sanitized = this.sanitizeGreek(text);
      for (let i = 0; i < sanitized.length; i++) {
        bytes.push(sanitized.charCodeAt(i) & 0xFF);
      }
    };

    bytes.push(ESC, 0x40);
    bytes.push(ESC, 0x61, 0x01);
    bytes.push(GS, 0x21, 0x11);
    pushStr('ΔΕΛΤΙΟ ΑΠΩΛΕΙΩΝ / ΦΘΟΡΩΝ');
    bytes.push(LF, LF);

    bytes.push(GS, 0x21, 0x00);
    bytes.push(ESC, 0x61, 0x00);

    const dateStr = log?.timestamp
      ? new Date(log.timestamp).toLocaleString('el-GR')
      : new Date().toLocaleString('el-GR');
    pushStr(`Ημερομηνία : ${dateStr}`);
    bytes.push(LF);
    pushStr(`Προϊόν      : ${log?.productName || log?.name || '-'}`);
    bytes.push(LF);
    pushStr(`Ποσότητα    : ${log?.quantity ?? '-'} ${log?.unit || 'τεμ'}`);
    bytes.push(LF);
    pushStr(`Αιτία       : ${log?.reason || 'Φθορά / Λήξη'}`);
    bytes.push(LF);
    pushStr(`Χρήστης     : ${log?.userName || log?.cashier || '-'}`);
    bytes.push(LF, LF);

    pushStr('--------------------------------');
    bytes.push(LF, LF);
    pushStr('Υπογραφή: ......................');
    bytes.push(LF, LF, LF);
    bytes.push(GS, 0x56, 0x41, 0x03);

    return new Uint8Array(bytes);
  }
}