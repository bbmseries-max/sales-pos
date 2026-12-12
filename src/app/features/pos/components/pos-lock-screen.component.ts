import { Component, input, output, signal, inject, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TenantConfigService } from '../../../core/services/tenant-config.service';

@Component({
  selector: 'app-pos-lock-screen',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (isLocked()) {
      <div class="fixed inset-0 bg-slate-950/95 backdrop-blur-xl z-50 flex flex-col items-center justify-center p-4 select-none">
        
        @if (isSetupMode()) {
          <!-- 1-TIME INITIAL ADMIN PIN SETUP (Brand-New Dashboard Tenant) -->
          <div class="w-full max-w-md bg-slate-900 border-2 border-emerald-500/40 rounded-3xl p-6 sm:p-7 shadow-2xl space-y-5 font-mono animate-in fade-in zoom-in-95">
            <div class="flex flex-col items-center text-center space-y-1.5">
              @if (!hasLogoError()) {
                <img
                  src="icons/maranth-lock.png"
                  alt="Maranth"
                  (error)="hasLogoError.set(true)"
                  class="h-12 w-auto object-contain drop-shadow-[0_4px_16px_rgba(16,185,129,0.25)] mb-1"
                />
              } @else {
                <span class="text-4xl block mb-1">🔐</span>
              }

              <span class="inline-block px-2.5 py-0.5 rounded-full bg-emerald-950 border border-emerald-700/60 text-[10px] font-bold text-emerald-300 uppercase tracking-wider">
                Πρώτη Ενεργοποίηση Καταστήματος
              </span>
              <h2 class="text-lg font-black tracking-wide text-slate-100 uppercase font-sans">
                {{ tenantConfig.activeShop().name }}
              </h2>
              <p class="text-xs text-slate-400 font-sans">
                Ορίστε τον 4-ψήφιο κωδικό Διαχειριστή (Admin PIN) για να ενεργοποιήσετε το ταμείο.
              </p>
            </div>

            <div class="space-y-3 text-xs">
              <div>
                <label class="block text-[11px] font-bold text-slate-400 uppercase mb-1">
                  Όνομα Υπευθύνου / Διαχειριστή
                </label>
                <input
                  type="text"
                  [ngModel]="setupAdminName() || defaultAdminName()"
                  (ngModelChange)="setupAdminName.set($event)"
                  placeholder="π.χ. Robert Cuko"
                  class="w-full h-11 px-3.5 bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl text-sm text-slate-100 font-sans font-bold focus:outline-none"
                />
              </div>

              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] font-bold text-emerald-400 uppercase mb-1">
                    Νέο Admin PIN (4 ψηφία) *
                  </label>
                  <input
                    type="password"
                    inputmode="numeric"
                    maxlength="4"
                    [ngModel]="setupPin()"
                    (ngModelChange)="setupPin.set($event)"
                    placeholder="••••"
                    class="w-full h-12 px-3 bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl text-center text-xl font-black tracking-[0.4em] text-emerald-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label class="block text-[11px] font-bold text-slate-400 uppercase mb-1">
                    Επιβεβαίωση PIN *
                  </label>
                  <input
                    type="password"
                    inputmode="numeric"
                    maxlength="4"
                    [ngModel]="setupConfirmPin()"
                    (ngModelChange)="setupConfirmPin.set($event)"
                    (keydown.enter)="submitInitialSetup()"
                    placeholder="••••"
                    class="w-full h-12 px-3 bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl text-center text-xl font-black tracking-[0.4em] text-slate-100 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            @if (localSetupError() || errorMessage()) {
              <p class="text-xs font-mono text-red-400 font-bold text-center">
                ⛔ {{ localSetupError() || errorMessage() }}
              </p>
            }

            <button
              type="button"
              (click)="submitInitialSetup()"
              class="w-full h-12 bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 font-sans font-black text-sm uppercase tracking-wider rounded-2xl shadow-lg shadow-emerald-500/20 transition cursor-pointer"
            >
              ✔ Αποθήκευση PIN &amp; Είσοδος
            </button>
          </div>
        } @else {
          <!-- STANDARD CASHIER / ADMIN PIN KEYPAD -->
          <div class="w-full max-w-sm space-y-6 text-center animate-in fade-in zoom-in-95">
            
            <!-- Brand Logo Header -->
            <div class="flex flex-col items-center justify-center space-y-1">
              @if (!hasLogoError()) {
                <img
                  src="icons/maranth-lock.png"
                  alt="Maranth"
                  (error)="hasLogoError.set(true)"
                  class="h-14 w-auto object-contain drop-shadow-[0_4px_16px_rgba(16,185,129,0.25)] mb-1"
                />
              } @else {
                <span class="text-4xl block mb-1">🔒</span>
              }

              <h2 class="text-lg font-black tracking-widest text-slate-100 uppercase">
                {{ tenantConfig.activeShop().name }}
              </h2>
              <p class="text-xs font-mono text-emerald-400 uppercase tracking-wider">
                Είσοδος Ταμεία • PIN
              </p>
            </div>

            <!-- PIN Progress Dots -->
            <div class="flex justify-center gap-3.5 py-1">
              @for (dot of [0, 1, 2, 3]; track dot) {
                <div 
                  class="w-4 h-4 rounded-full border-2 transition-all duration-200"
                  [class.bg-emerald-400]="pin().length > dot"
                  [class.border-emerald-400]="pin().length > dot"
                  [class.shadow-lg]="pin().length > dot"
                  [class.shadow-emerald-500/50]="pin().length > dot"
                  [class.border-slate-700]="pin().length <= dot"
                  [class.bg-slate-900]="pin().length <= dot"
                ></div>
              }
            </div>

            @if (errorMessage()) {
              <p class="text-xs font-mono text-red-400 font-bold animate-bounce">{{ errorMessage() }}</p>
            }

            <!-- Numpad Grid -->
            <div class="grid grid-cols-3 gap-2.5">
              @for (num of ['1', '2', '3', '4', '5', '6', '7', '8', '9']; track num) {
                <button 
                  type="button"
                  (click)="enterDigit(num)"
                  class="h-14 rounded-2xl bg-slate-900 border border-slate-800 hover:border-emerald-500/60 hover:bg-slate-850 active:scale-95 text-xl font-mono font-bold text-slate-100 transition duration-150 cursor-pointer shadow-md"
                >
                  {{ num }}
                </button>
              }
              <button 
                type="button" 
                (click)="clearPin()"
                class="h-14 rounded-2xl bg-slate-900 border border-slate-800 hover:border-red-500/60 hover:text-red-400 active:scale-95 text-xs font-mono font-bold text-slate-400 transition cursor-pointer"
              >
                CLEAR
              </button>
              <button 
                type="button"
                (click)="enterDigit('0')"
                class="h-14 rounded-2xl bg-slate-900 border border-slate-800 hover:border-emerald-500/60 hover:bg-slate-850 active:scale-95 text-xl font-mono font-bold text-slate-100 transition duration-150 cursor-pointer shadow-md"
              >
                0
              </button>
              <button 
                type="button"
                (click)="backspace()"
                class="h-14 rounded-2xl bg-slate-900 border border-slate-800 hover:border-slate-700 active:scale-95 text-xl font-mono font-bold text-slate-400 transition cursor-pointer"
              >
                ⌫
              </button>
            </div>

          </div>
        }

      </div>
    }
  `
})
export class PosLockScreenComponent {
  public tenantConfig = inject(TenantConfigService);

  isLocked = input<boolean>(false);
  cashiers = input<any[]>([]);
  errorMessage = input<string>('');
  isSetupMode = input<boolean>(false);
  defaultAdminName = input<string>('');

  pinSubmit = output<string>();
  setupSubmit = output<{ pin: string; confirmPin: string; adminName: string }>();

  pin = signal<string>('');
  hasLogoError = signal<boolean>(false);

  // 1-Time Initial Admin Setup signals
  setupAdminName = signal<string>('');
  setupPin = signal<string>('');
  setupConfirmPin = signal<string>('');
  localSetupError = signal<string>('');

  @HostListener('window:keydown', ['$event'])
  handleKeyboard(event: KeyboardEvent): void {
    // Do not intercept digits while user is typing in the 1-time initial setup inputs
    if (!this.isLocked() || this.isSetupMode()) return;

    if (event.key >= '0' && event.key <= '9') {
      event.preventDefault();
      event.stopPropagation();
      this.enterDigit(event.key);
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      this.backspace();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.clearPin();
    }
  }

  enterDigit(d: string): void {
    if (this.pin().length < 4) {
      const next = this.pin() + d;
      this.pin.set(next);

      if (next.length === 4) {
        this.pinSubmit.emit(next);
        this.clearPin();
      }
    }
  }

  clearPin(): void {
    this.pin.set('');
  }

  backspace(): void {
    this.pin.set(this.pin().slice(0, -1));
  }

  submitInitialSetup(): void {
    this.localSetupError.set('');
    const pin = this.setupPin().trim();
    const confirm = this.setupConfirmPin().trim();

    if (!/^\d{4}$/.test(pin)) {
      this.localSetupError.set('Εισάγετε ακριβώς 4 ψηφία για το Admin PIN.');
      return;
    }
    if (pin !== confirm) {
      this.localSetupError.set('Τα δύο PIN δεν ταιριάζουν.');
      return;
    }

    this.setupSubmit.emit({
      pin,
      confirmPin: confirm,
      adminName: (this.setupAdminName() || this.defaultAdminName() || '').trim()
    });
  }
}