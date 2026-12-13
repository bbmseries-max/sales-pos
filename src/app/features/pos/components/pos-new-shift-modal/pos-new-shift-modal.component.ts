import {
  Component,
  Input,
  Output,
  EventEmitter,
  OnChanges,
  SimpleChanges,
  signal,
  computed,
  ViewChild,
  ElementRef
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Cashier } from '../../../../core/models/cashier-shift.model';

export interface StartShiftPayload {
  cashierId: string;
  pin: string;
  openingFloat: number;
}

@Component({
  selector: 'app-pos-new-shift-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './pos-new-shift-modal.component.html'
})
export class PosNewShiftModalComponent implements OnChanges {
  @Input({ required: true }) isOpen = false;
  @Input() cashiers: Cashier[] = [];
  @Input() preselectedCashierId = '';
  @Input() defaultFloat = 50.0;
  @Input() errorMessage = '';

  @Output() close = new EventEmitter<void>();
  @Output() lockTerminal = new EventEmitter<void>();
  @Output() startShift = new EventEmitter<StartShiftPayload>();

  public selectedCashierId = signal<string>('');
  public pin = signal<string>('');
  public openingFloat = signal<number>(50.0);
  public localError = signal<string>('');

  @ViewChild('pinInput') pinInput?: ElementRef<HTMLInputElement>;

  public onPinChange(val: string): void {
    this.pin.set(String(val ?? ''));
    if (this.localError()) {
      this.localError.set('');
    }
  }

  public selectCashier(c: Cashier): void {
    this.selectedCashierId.set(c.id);
    this.localError.set('');
    setTimeout(() => this.pinInput?.nativeElement?.focus(), 50);
  }

  public activeError = computed(() => this.localError() || this.errorMessage);

  public ngOnChanges(changes: SimpleChanges): void {
    if (changes['isOpen']?.currentValue === true) {
      this.pin.set('');
      this.localError.set('');
      this.openingFloat.set(Number(this.defaultFloat) >= 0 ? Number(this.defaultFloat) : 50.0);
      this.syncDefaultCashier();
    } else if (changes['cashiers'] && this.isOpen && !this.selectedCashierId()) {
      this.syncDefaultCashier();
    }
  }

  private syncDefaultCashier(): void {
    const activeList = (this.cashiers || []).filter(c => c.isActive !== false);
    if (this.preselectedCashierId && activeList.some(c => c.id === this.preselectedCashierId)) {
      this.selectedCashierId.set(this.preselectedCashierId);
      return;
    }
    if (activeList.length === 1) {
      this.selectedCashierId.set(activeList[0].id);
      return;
    }
    if (!activeList.some(c => c.id === this.selectedCashierId())) {
      this.selectedCashierId.set('');
    }
    setTimeout(() => this.pinInput?.nativeElement?.focus(), 80);
  }

  public setFloatPreset(amount: number): void {
    this.openingFloat.set(Math.max(0, Number(amount) || 0));
  }

  public handleConfirm(): void {
    this.localError.set('');
    const cashierId = this.selectedCashierId();
    if (!cashierId) {
      this.localError.set('Επιλέξτε ταμία για την έναρξη βάρδιας.');
      return;
    }

    const cleanPin = this.pin().trim();
    if (!cleanPin) {
      this.localError.set('Εισάγετε το PIN του ταμία.');
      return;
    }

    const floatVal = Number(this.openingFloat());
    if (isNaN(floatVal) || floatVal < 0) {
      this.localError.set('Το αρχικό ταμείο (Float) δεν μπορεί να είναι αρνητικό.');
      return;
    }

    this.startShift.emit({
      cashierId,
      pin: cleanPin,
      openingFloat: Number(floatVal.toFixed(2))
    });
  }
}