import {
  Component,
  computed,
  Input,
  inject,
  Output,
  EventEmitter,
  OnChanges,
  SimpleChanges,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Cashier, CashierRole } from '../../../../core/models/cashier-shift.model';
import { TenantConfigService } from '../../../../core/services/tenant-config.service';

export interface NewCashierPayload {
  name: string;
  pin: string;
  role: CashierRole;
  storeId: string;
}

@Component({
  selector: 'app-pos-employee-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './pos-employee-modal.component.html'
})
export class PosEmployeeModalComponent implements OnChanges {
  private tenantConfig = inject(TenantConfigService);

  @Input({ required: true }) isOpen = false;
  @Input() cashiers: Cashier[] = [];
  @Input() defaultStoreId = '';

  @Output() close = new EventEmitter<void>();
  @Output() saveEmployee = new EventEmitter<NewCashierPayload>();
  @Output() toggleCashier = new EventEmitter<{ cashierId: string; status: boolean }>();

  public activeStoreCode = computed(
    () => (this.tenantConfig.activeShop()?.code || this.defaultStoreId || '').trim()
  );

  public activeStoreLabel = computed(() => {
    const shop = this.tenantConfig.activeShop();
    const code = this.activeStoreCode();
    if (!code) return 'Μη ορισμένο κατάστημα';
    return shop?.name ? `${shop.name} (${code})` : code;
  });

  public form = signal<NewCashierPayload>({
    name: '',
    pin: '',
    role: 'CASHIER',
    storeId: ''
  });

  public localError = signal<string>('');

  public ngOnChanges(changes: SimpleChanges): void {
    if (changes['isOpen']?.currentValue === true) {
      this.resetForm();
    }
  }

  private resetForm(): void {
    this.localError.set('');
    this.form.set({
      name: '',
      pin: '',
      role: 'CASHIER',
      storeId: this.activeStoreCode()
    });
  }

  public handleSave(): void {
    this.localError.set('');
    const data = this.form();
    const resolvedStoreId = this.activeStoreCode();

    if (!resolvedStoreId) {
      this.localError.set('Δεν εντοπίστηκε ενεργό κατάστημα (Tenant).');
      return;
    }
    if (!data.name.trim()) {
      this.localError.set('Εισάγετε όνομα υπαλλήλου.');
      return;
    }
    if (!/^\d{4,6}$/.test(data.pin.trim())) {
      this.localError.set('Εισάγετε 4-ψήφιο ή 6-ψήφιο αριθμητικό PIN.');
      return;
    }

    this.saveEmployee.emit({
      name: data.name.trim(),
      pin: data.pin.trim(),
      role: data.role,
      storeId: resolvedStoreId
    });

    this.resetForm();
  }
}