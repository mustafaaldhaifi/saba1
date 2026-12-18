import { activityStorage } from '../core/activity-storage';
import { activityPath, withActivityId } from '../core/activity-context';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import {
  Component,
  ElementRef,
  HostListener,
  inject,
  Inject,
  PLATFORM_ID,
  QueryList,
  ViewChild,
  ViewChildren,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import {
  addDoc,
  and,
  collection,
  deleteDoc,
  doc,
  DocumentReference,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  getFirestore,
  limit,
  or,
  orderBy,
  query,
  QueryConstraint,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from '../core/scoped-firestore';
import { ApiService } from '../api.service';
import { collectionNames } from '../Shareds';
import { environment } from '../../env';
import { PdfService } from '../pdf.service';
import { orderDateExpired } from '../features/branches/domain/order-deadline';
import { ConstraintChecker } from './constraint-checker';
import { DailyReportsService } from '../dailyReports.service';
import { from, map, retry, Subscription } from 'rxjs';
import { ReasonDialogComponent } from '../reason-dialog/reason-dialog.component';
import { ModalService } from '../CustomModalService';
import { AlertDialogComponent } from '../confirm-dialog/confirm-dialog.component';
import { ReasonDialogComponent2 } from '../reason-dialog2/reason-dialog2.component';
import {
  ColumnConstraint,
  ColumnConstraintsService,
} from './column-constraints.service';
import {
  LockRulePayload,
  DefaultValueRulePayload,
  MaxValueRulePayload,
  RulePayload,
  WeeklyQuotaRule,
} from './inventory-rules.model';
// استيراد الدوال الأساسية من /firestore
import { Firestore } from '@angular/fire/firestore';

// استيراد collectionData المخصصة لـ RxJS من المسار الفرعي
import { collectionData } from '@angular/fire/firestore';
import {
  BranchHeaderComponent,
  BranchHeaderOrderType,
} from '../features/branches/components/branch-header/branch-header.component';
import {
  BranchDateActionsComponent,
  BranchOrderDateOption,
  BranchDateTimestamp,
} from '../features/branches/components/branch-date-actions/branch-date-actions.component';
import { BranchOrderContextComponent } from '../features/branches/components/branch-order-context/branch-order-context.component';
import { BranchOrderActionsComponent } from '../features/branches/components/branch-order-actions/branch-order-actions.component';
import {
  BranchDailyReportGroupEvent,
  BranchDailyToolbarComponent,
} from '../features/branches/components/branch-daily-toolbar/branch-daily-toolbar.component';
import { PdfReportService } from '../features/reports/data/pdf-report.service';
import { BranchAccountReaderService } from '../features/branches/data/branch-account-reader.service';
import {
  BranchOrderRowEvent,
  BranchStandardOrderTableComponent,
} from '../features/branches/components/branch-standard-order-table/branch-standard-order-table.component';
import { BranchDailyOrderTableComponent } from '../features/branches/components/branch-daily-order-table/branch-daily-order-table.component';
import { DailyOrderTableFacade } from '../features/branches/components/branch-daily-order-table/branch-daily-order-table.component';
import { DailyReportTransactionService } from '../features/branches/data/daily-report-transaction.service';
import { DailyReportCalculatorService } from '../features/inventory/data/daily-report-calculator.service';
import {
  InventoryTransfer,
  InventoryTransferService,
  TransferDraft,
  TransferKind,
  transferDate,
  transferDayId,
  transferExpiry,
} from '../features/inventory/data/inventory-transfer.service';
import { BranchPageDataService } from '../features/branches/data/branch-page-data.service';
import { AdminBranchViewService } from '../features/branches/data/admin-branch-view.service';
import { ProductsReaderService } from '../features/inventory/data/products-reader.service';
import { BranchPreOrdersReaderService } from '../features/branches/data/branch-preorders-reader.service';
import { OrderDraftStorageService } from '../features/orders/data/order-draft-storage.service';
import {
  OrderDraftField,
  OrderDraftIdentity,
  OrderDraftRow,
} from '../features/orders/models/order-draft.models';
import { SurveyService } from '../features/surveys/services/survey.service';
import { ExpiredSurveyDocument } from '../features/surveys/services/survey-expiry';

@Component({
  selector: 'app-branch',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReasonDialogComponent,
    BranchHeaderComponent,
    BranchDateActionsComponent,
    BranchOrderContextComponent,
    BranchOrderActionsComponent,
    BranchDailyToolbarComponent,
    BranchStandardOrderTableComponent,
    BranchDailyOrderTableComponent,
  ],
  templateUrl: './branch.component.html',
  styleUrls: ['./branch.component.css'],
})
export class BranchComponent {
  /** Typed contract exposed to the extracted daily table. */
  readonly dailyTableContext: DailyOrderTableFacade = this;

  transferBranches: { id: string; name: string }[] = [];
  incomingTransfers: InventoryTransfer[] = [];
  returnableIncoming: InventoryTransfer[] = [];
  outgoingTransfers: InventoryTransfer[] = [];
  transferModalItem: any = null;
  transferModalBranchId = '';
  transferModalKind: TransferKind = 'returnable';
  transferReturnParent: InventoryTransfer | null = null;
  transferDecisionBusy = '';
  transferError = '';
  transferSending = false;
  transferDayState: Record<string, any> = {};
  transferDayDate = '';
  blockedTransferDate = '';
  blockedTransferUntil = 0;
  private stopIncomingTransfers?: () => void;
  private stopOutgoingTransfers?: () => void;
  orderDeadlineDays: number | null = null;
  orderDeadlineLoading = false;
  orderDeadlineError = false;
  orderDeadlineNow = new Date();

  private async loadOrderDeadline(): Promise<void> {
    const typeId = this.selectedType?.id;
    this.orderDeadlineLoading = typeId !== '5';
    this.orderDeadlineError = false;
    this.orderDeadlineDays = null;
    if (!typeId || typeId === '5') return;
    try {
      const snapshot = await getDocFromServer(doc(this.apiService.db, 'settings', `order_deadline_${typeId}`));
      if (this.selectedType?.id !== typeId) return;
      const rule = snapshot.data();
      const days = Number(rule?.['graceDays']);
      this.orderDeadlineDays = rule?.['enabled'] === true && rule?.['typeId'] === typeId &&
        typeof rule?.['graceDays'] === 'number' &&
        Number.isInteger(days) && days >= 0 && days <= 30 ? days : null;
      this.orderDeadlineLoading = false;
    } catch (error) {
      console.error('Unable to load order deadline:', error);
      // Leave date actions unavailable when the saved rule cannot be checked.
      if (this.selectedType?.id === typeId) {
        this.orderDeadlineLoading = true;
        this.orderDeadlineError = true;
      }
    }
  }

  isOrderDateExpired(date: { toDate(): Date } | null | undefined): boolean {
    return !!date && this.selectedType?.id !== '5' &&
      orderDateExpired(date.toDate(), this.orderDeadlineDays);
  }

  private async maySaveOrderDate(): Promise<boolean> {
    await this.loadOrderDeadline();
    if (this.orderDeadlineLoading) {
      alert('تعذر التحقق من مهلة الطلبية. أعد المحاولة.');
      return false;
    }
    if (this.isOrderDateExpired(this.selectedDate)) {
      alert('تم تجاوز المهلة لهذا التاريخ.');
      return false;
    }
    return true;
  }
  private outgoingVisibilityTimer?: ReturnType<typeof setTimeout>;

  private showRecentOutgoingTransfers(transfers: InventoryTransfer[]): void {
    if (this.outgoingVisibilityTimer) clearTimeout(this.outgoingVisibilityTimer);
    const now = Date.now();
    const acceptedUntil = (item: InventoryTransfer) =>
      (item.respondedAt?.toMillis() ?? item.createdAt?.toMillis() ?? 0) + 86400000;
    this.outgoingTransfers = transfers.filter(item =>
      item.status !== 'accepted' || acceptedUntil(item) > now,
    );
    const nextExpiry = Math.min(...this.outgoingTransfers
      .filter(item => item.status === 'accepted')
      .map(acceptedUntil));
    if (Number.isFinite(nextExpiry)) {
      this.outgoingVisibilityTimer = setTimeout(
        () => this.showRecentOutgoingTransfers(transfers),
        Math.max(1, nextExpiry - now + 1),
      );
    }
  }

  isTransferLocked(productId: string): boolean {
    return Boolean(
      this.transferDayState?.['lockedProducts']?.[productId] ||
      this.transferDayState?.['pendingProducts']?.[productId],
    );
  }

  isTransferPending(productId: string): boolean {
    return Boolean(this.transferDayState?.['pendingProducts']?.[productId]);
  }

  canEnterTransfer(item: any): boolean {
    return !this.transferUnavailableReason(item);
  }

  transferUnavailableReason(item: any): string {
    if (item.isSales) return 'هذا المنتج بيعي ولا يملك رصيدًا قابلًا للتحويل.';
    if (
      this.selectedType?.id !== '5' ||
      !this.dateToAddInDaily ||
      this.isReadDailyMode
    )
      return 'التحويل متاح عند فتح جرد للإضافة فقط.';
    if (this.isTransferPending(item.productId))
      return 'التحويل بانتظار رد الفرع المستلم.';
    if (this.isTransferLocked(item.productId))
      return 'تم تأكيد تحويل هذا المنتج لهذا اليوم.';
    if (
      !this.isAdmin &&
      this.isColumnLocked(item.productId, 'transfer', this.selectedDate)
    )
      return 'حقل التحويل مغلق لهذا المنتج.';
    if (this.isLoading || this.transferSending)
      return 'انتظر اكتمال العملية الحالية.';
    return '';
  }

  async onTransferQuantityChange(item: any, index: number): Promise<void> {
    const quantity = Number(item.pendingTransferQty);
    if (!item.pendingTransferQty) {
      return;
    }
    if (
      !this.canEnterTransfer(item) ||
      !Number.isFinite(quantity) ||
      quantity <= 0
    ) {
      item.pendingTransferQty = '';
      alert('أدخل كمية تحويل موجبة وصحيحة.');
      return;
    }
    this.transferModalItem = item;
    this.transferReturnParent = null;
    this.transferModalBranchId = '';
    this.transferModalKind = 'returnable';
    this.transferError = '';
    try {
      this.transferBranches = await this.inventoryTransfers.branches(
        this.branch.id,
      );
      if (!this.transferBranches.length)
        this.transferError = 'لا يوجد فرع آخر في هذا النشاط.';
    } catch (error) {
      this.transferError = 'تعذر تحميل الفروع. أعد المحاولة.';
    }
  }

  async sendTransfer(): Promise<void> {
    const item = this.transferModalItem;
    const branch = this.transferBranches.find(
      (branch) => branch.id === this.transferModalBranchId,
    );
    if (!item || !branch) {
      this.transferError = 'اختر الفرع المستلم.';
      return;
    }
    if (!this.canEnterTransfer(item)) {
      this.transferError = 'انتهى يوم التحويل أو أصبح الصنف مقفلًا.';
      return;
    }
    const draft: TransferDraft = {
      productId: item.productId,
      productName: item.productName,
      quantity: Number(item.pendingTransferQty),
      destinationBranchId: branch.id,
      destinationBranchName: branch.name,
      transferKind: this.transferModalKind,
      ...(item.products?.length
        ? { addProductId: (item.products.find((product: any) => !product.isSales) ?? item.products[0]).productId }
        : {}),
      ...(this.transferReturnParent
        ? { returnOfTransferId: this.transferReturnParent.id }
        : {}),
    };
    this.transferSending = true;
    this.transferError = '';
    try {
      await this.inventoryTransfers.send(
        this.branch.id,
        transferDate(this.dateToAddInDaily!),
        draft,
        Number(item.closeStock),
        this.isReadDailyMode ? item.dailyReportId : undefined,
        typeof item.openingStockId === 'string'
          ? item.openingStockId
          : undefined,
      );
      const fresh = await this.inventoryTransfers.day(
        this.branch.id,
        transferDate(this.dateToAddInDaily!),
      );
      if (this.isReadDailyMode) {
        this.transferDayState = fresh;
        item.pendingTransferQty = Number(
          fresh['reservedQuantities']?.[item.productId] || 0,
        );
      } else {
        await this.refreshTransferDay(fresh);
      }
      this.transferModalItem = null;
      this.transferReturnParent = null;
    } catch (error: any) {
      this.transferError =
        error?.message || 'تعذر إرسال التحويل. أعد المحاولة.';
    } finally {
      this.transferSending = false;
    }
  }

  cancelTransferDraft(): void {
    if (this.transferModalItem) {
      this.transferModalItem.pendingTransferQty = '';
    }
    this.transferModalItem = null;
    this.transferReturnParent = null;
  }

  startReturn(transfer: InventoryTransfer): void {
    const outstanding =
      transfer.quantity - Number(transfer.returnedQuantity || 0);
    const row = this.combinedData.find(
      (item: any) => item.productId === transfer.productId,
    );
    if (
      !this.dateToAddInDaily ||
      !row ||
      !this.canEnterTransfer(row) ||
      outstanding <= 0
    ) {
      alert('افتح جرد يوم متاح لهذا الصنف قبل تسجيل الإرجاع.');
      return;
    }
    row.pendingTransferQty = outstanding;
    this.transferReturnParent = transfer;
    this.transferModalItem = row;
    this.transferModalKind = 'nonReturnable';
    this.transferBranches = [
      { id: transfer.sourceBranchId, name: transfer.sourceBranchName },
    ];
    this.transferModalBranchId = transfer.sourceBranchId;
    this.transferError = '';
  }

  private settleNegativeClosingStock(row: any, children?: any[], addProductId?: string): void {
    const grouped = children?.length ? children : undefined;
    const calculationRow = grouped ? { ...row, products: grouped } : row;
    const unit = Number(row.productUnit ?? 1);
    // Remove the previous automatic adjustment before calculating the new one.
    // This also handles edits that reduce a quantity after an earlier shortage.
    for (const target of grouped ?? [row]) {
      const previous = Number(target.dailyExcessQuantity || 0);
      target.add = Number(target.add || 0) - previous;
      target.dailyExcessQuantity = 0;
    }
    const remaining = Number(this.calculateClosingStock(calculationRow, undefined, unit));

    if (remaining < 0) {
      const target = grouped
        ? grouped.find((child: any) => child.productId === addProductId)
          ?? grouped.find((child: any) => !child.isSales)
          ?? grouped[0]
        : row;
      target.add = Number(target.add || 0) - remaining;
      target.dailyExcessQuantity = -remaining;
    }

    if (grouped) {
      row.add = grouped.reduce((sum: number, child: any) => sum + Number(child.add || 0), 0);
      row.dailyExcessQuantity = grouped.reduce((sum: number, child: any) => sum + Number(child.dailyExcessQuantity || 0), 0);
    }
    row.closeStock = this.calculateClosingStock(calculationRow, undefined, unit);
  }

  private applyAcceptedTransferToRow(item: any, quantity: number, addProductId?: string): void {
    item.transfer = Number(item.transfer || 0) + quantity;
    this.settleNegativeClosingStock(item, item.products, addProductId);
  }

  async decideTransfer(
    transfer: InventoryTransfer,
    accept: boolean,
  ): Promise<void> {
    if (
      this.transferDecisionBusy ||
      !confirm(accept ? 'تأكيد قبول الكمية المحولة؟' : 'تأكيد رفض التحويل؟')
    )
      return;
    this.transferDecisionBusy = transfer.id;
    try {
      const decision = await this.inventoryTransfers.decide(
        transfer.id,
        this.branch.id,
        accept,
      );
      this.incomingTransfers = this.incomingTransfers.filter(
        (item) => item.id !== transfer.id,
      );
      if (
        accept &&
        this.selectedType?.id === '5' &&
        this.dateToAddInDaily &&
        transferDate(this.dateToAddInDaily) === decision.acceptedBusinessDate
      ) {
        if (this.isReadDailyMode) {
          this.dailyReportService.invalidateReportCache(
            this.branch.id,
            '5',
            this.dateToAddInDaily,
          );
          await this.getDailyReports(
            this.dateToAddInDaily,
            this.dateToAddInDaily,
          );
          this.combineDataWithReports();
          this.transferDayState = await this.inventoryTransfers.day(
            this.branch.id,
            transferDate(this.dateToAddInDaily),
          );
        } else {
          const day = transferDate(this.dateToAddInDaily);
          const fresh = await this.inventoryTransfers.day(this.branch.id, day);
          for (const item of this.combinedData) {
            const difference =
              Number(fresh['acceptedNet']?.[item.productId] || 0) -
              Number(
                this.transferDayState['acceptedNet']?.[item.productId] || 0,
              );
            if (difference) {
              this.applyAcceptedTransferToRow(item, difference, fresh['addProducts']?.[item.productId]);
            }
          }
          this.transferDayState = fresh;
          this.transferDayDate = day;
        }
      }
    } catch (error: any) {
      alert(error?.message || 'تعذر تنفيذ الرد على التحويل.');
    } finally {
      this.transferDecisionBusy = '';
    }
  }

  private watchTransfers(): void {
    this.stopIncomingTransfers?.();
    this.stopOutgoingTransfers?.();
    if (this.outgoingVisibilityTimer) clearTimeout(this.outgoingVisibilityTimer);
    this.stopIncomingTransfers = this.inventoryTransfers.watchIncoming(
      this.branch.id,
      (transfers) => {
        this.incomingTransfers = transfers.filter(
          (item) =>
            item.status === 'pending' &&
            item.expiresAt?.toMillis() > Date.now(),
        );
        this.returnableIncoming = transfers.filter(
          (item) =>
            item.status === 'accepted' &&
            item.transferKind === 'returnable' &&
            Number(item.returnedQuantity || 0) < item.quantity,
        );
      },
      (error) => console.error('Unable to load incoming transfers:', error),
    );
    this.stopOutgoingTransfers = this.inventoryTransfers.watchOutgoing(
      this.branch.id,
      (transfers) => {
        this.showRecentOutgoingTransfers(transfers);
        if (
          this.dateToAddInDaily &&
          !this.isReadDailyMode &&
          transfers.some(
            (item) =>
              item.businessDate === transferDate(this.dateToAddInDaily!) &&
              item.status !== 'pending',
          )
        ) {
          void this.refreshTransferDay();
        }
        if (
          this.blockedTransferDate &&
          !transfers.some(
            (item) =>
              item.businessDate === this.blockedTransferDate &&
              item.status === 'pending' &&
              item.expiresAt?.toMillis() > Date.now(),
          )
        ) {
          void this.initDaily();
        }
      },
      (error) => console.error('Unable to load outgoing transfers:', error),
    );
  }

  private async refreshTransferDay(
    snapshot?: Record<string, any>,
  ): Promise<void> {
    if (!this.dateToAddInDaily || this.isReadDailyMode) return;
    const day = transferDate(this.dateToAddInDaily);
    if (day !== this.transferDayDate) return;
    const fresh =
      snapshot || (await this.inventoryTransfers.day(this.branch.id, day));
    for (const item of this.combinedData) {
      const difference =
        Number(fresh['acceptedNet']?.[item.productId] || 0) -
        Number(this.transferDayState['acceptedNet']?.[item.productId] || 0);
      if (difference) {
        this.applyAcceptedTransferToRow(item, difference, fresh['addProducts']?.[item.productId]);
      }
      if (
        fresh['pendingProducts']?.[item.productId] ||
        this.transferDayState['pendingProducts']?.[item.productId]
      ) {
        item.pendingTransferQty = Number(
          fresh['reservedQuantities']?.[item.productId] || 0,
        );
      }
    }
    this.transferDayState = fresh;
  }

  /** Reads individual daily column choices, falling back to older stock settings. */
  get hiddenDailyInventoryColumns(): string[] {
    if (this.isAdmin) return [];
    const data = this.branch?.data;
    const supported = [
      'openingStockQnt',
      'recieved',
      'add',
      'sales',
      'staffMeal',
      'freeIncrease',
      'canceled',
      'directTransfer',
      'transfer',
      'dameged',
      'closeStock',
    ];
    if (Array.isArray(data?.dailyInventoryHiddenColumns)) {
      return data.dailyInventoryHiddenColumns.filter((id: string) =>
        supported.includes(id),
      );
    }
    const older = data?.hideDailyStockColumns === true;
    return [
      (typeof data?.hideOpeningStockColumn === 'boolean'
        ? data.hideOpeningStockColumn
        : older) && 'openingStockQnt',
      (typeof data?.hideClosingStockColumn === 'boolean'
        ? data.hideClosingStockColumn
        : older) && 'closeStock',
    ].filter((id): id is string => typeof id === 'string');
  }

  isDailyColumnHidden(columnId: string): boolean {
    return this.hiddenDailyInventoryColumns.includes(columnId);
  }

  /** Branch mode alone applies the older combined stock-column setting. */
  get hideDailyStockColumnsInTable(): boolean {
    return (
      this.isDailyColumnHidden('openingStockQnt') &&
      this.isDailyColumnHidden('closeStock')
    );
  }

  /**
   * Lists opening balances that still need input outside the hidden daily table.
   * 1. Skip historical reports, which cannot accept new opening balances.
   * 2. Keep incomplete stock rows available for the existing save flow.
   */
  get pendingOpeningStockRows(): { item: any; index: number }[] {
    // STEP 1: The read-only daily report does not need an entry panel.
    if (this.isReadDailyMode) return [];

    // STEP 2: Preserve access to new or empty opening balances.
    return this.combinedData
      .map((item: any, index: number) => ({ item, index }))
      .filter(
        ({ item }) =>
          !item.isSales &&
          (item.openingStockId === -1 ||
            item.openingStockId == null ||
            item.openingStockId === '' ||
            item.openingStockQnt == null ||
            item.openingStockQnt === ''),
      );
  }

  /**
   * Prepares PDF rows for the branch's hidden daily columns.
   * 1. Leave exports unchanged when every column is visible.
   * 2. Copy rows and blank hidden values without changing stored calculations.
   */
  private dailyRowsForExport(rows: any[]): any[] {
    // STEP 1: Avoid copying reports with no hidden columns.
    const hidden = this.hiddenDailyInventoryColumns;
    if (!hidden.length) return rows;

    // STEP 2: PDF generation receives copies; live form values are not altered.
    return rows.map((item: any) => ({
      ...item,
      ...Object.fromEntries(hidden.map((id) => [id, ''])),
    }));
  }

  /** Applies the type chosen in the presentational branch header. */
  changeOrderType(type: BranchHeaderOrderType): void {
    this.selectedType = type;
    void this.onSelectTypeChange();
  }

  /** Receives an existing order date from the date-actions presentation component. */
  selectOrderDate(order: BranchOrderDateOption): void {
    void this.onSelectDate(order);
  }

  /** Starts a new branch order for an administrator-enabled date. */
  startNewOrder(date: BranchDateTimestamp): void {
    this.addNewOrder(date);
  }

  /** Branch name used by the context presentation component. */
  get selectedBranchName(): string {
    return this.branch?.data?.name ?? '';
  }

  /** Loads the selected daily report date from the daily-toolbar component. */
  selectDailyReportDate(date: Date): void {
    void this.onDailyDateChange(date);
  }

  /** Delegates grouped daily PDF export without coupling the toolbar to PDF code. */
  exportDailyReportGroup(event: BranchDailyReportGroupEvent): void {
    void this.exportallPdfDaily(event.key, event.dates);
  }

  /** Delegates grouped daily notes PDF export. */
  exportDailyNotesGroup(event: BranchDailyReportGroupEvent): void {
    void this.exportallNotesPdfDaily(event.key, event.dates);
  }

  /** Adapts standard-table quantity events to the existing branch rules. */
  updateRequestedQuantity(event: BranchOrderRowEvent): void {
    this.onQntChange(event.index, event.item);
  }

  /** Applies an unmatched received quantity entered in the standard order table. */
  updateUnmatchedQuantity(event: BranchOrderRowEvent): void {
    if (event.domEvent) {
      this.onInputQ(event.domEvent, event.index, event.item);
    }
  }

  /** Adapts the cash controls to the existing update tracking logic. */
  updateCashToggle(event: BranchOrderRowEvent): void {
    this.onCashToggle(event.index, event.item);
  }

  /** Registers a changed cash value in the existing order draft. */
  updateCashValue(event: BranchOrderRowEvent): void {
    this.onCashInput(event.index, event.item);
  }

  isReadDailyMode: boolean;

  isAdminAccount = false;
  isAdmin = false;

  /** Changes the branch presentation while retaining the signed-in administrator account. */
  setAdminMode(adminMode: boolean): void {
    if (!this.isAdminAccount) return;
    this.isAdmin = adminMode;
    this.adminBranchView.adminMode = adminMode;
  }

  /** Opens the selected branch's existing survey page from branch mode. */
  openBranchSurveys(): void {
    if (this.isAdminAccount && !this.isAdmin) {
      void this.router.navigate(
        [activityPath('branch/surveys', this.router.url)],
        { queryParams: { returnUrl: activityPath('branch', this.router.url) } },
      );
    }
  }

  /** Returns to the existing dashboard to select another branch. */
  returnToDashboard(): void {
    if (this.isAdminAccount)
      void this.router.navigate([activityPath('dashboard', this.router.url)]);
  }
  dialyNote: any[] = [];
  Object: any;
  fullyFilledMonths: any;

  /** Exports the selected standard branch order through the reports feature. */
  exportPdf(): void {
    const date = this.selectedDate.toDate();

    const formattedDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

    const isMonthally = this.selectedType.id == 'WbAP06wLDRvZFTYUtkjU';
    const data = this.getOrders(this.branch.id, isMonthally);

    this.pdfReports.exportBranchReport({
      rows: data,
      date: formattedDate,
      branchName: this.branch.data.name,
      typeName: this.selectedType.name_en,
      isMonthly: isMonthally,
      isBranchLayout: true,
    });
  }
  getOrders(branchId: any, isMonthally: boolean): any[][] {
    const data = this.data;

    const result: any[][] = [];

    for (let i = 0; i < data.length; i++) {
      const product = data[i];
      const order = this.getOrder2(branchId, product.id);

      if (order) {
        if (isMonthally) {
          result.push([
            product.name,
            order.qntF,
            product.unitF,
            // order.qnt,
            // product.unit
          ]);
        } else {
          result.push([
            product.name,
            // order.qntF,
            // product.unitF,
            order.qntF,
            product.unitF,
            order.qnt,
            product.unit,
          ]);
        }
      }
    }
    // console.log('data', data);

    return result;
  }

  // ifCurrentDateInPreOrders1 = false
  ordersToAdd: any = [];
  ordersToUpdate: any = [];
  preOrders: any = [];
  isLoading = false;
  branch: any;
  data: any = [];
  selectedDate: any;
  combinedData: any[] = [];
  branchOrders: any[] = [];
  types: any[] = [];
  selectedType: any;
  isToAddMode = false;
  isPreSent = false;
  selectedPreOrder: any;
  currentTimestamp: any; // Get the current Firebase Timestamp
  datesToAdd: any = [];
  groupedData: any = [];
  rowIndexes: number[] = [];
  isOn: any;
  orderUpdates: any;
  dailyReportUpdates: any;
  ///
  constraints: ColumnConstraint[] = [];
  private sub!: Subscription;
  ///
  lockRules: LockRulePayload[] = [];
  defaultValueRules: DefaultValueRulePayload[] = [];
  maxValueRules: MaxValueRulePayload[] = [];
  weeklyQuotaRules: any[] = [];

  version: any;
  draftSavedAt: Date | null = null;
  isDraftSaved = false;
  private readonly lockedDraftFields = new Set<string>();
  private readonly unsavedDraftFields = new Set<string>();
  private surveyCheckTimer?: ReturnType<typeof setInterval>;
  private checkingSurveys = false;
  private checkingExpiryWarnings = false;
  expiryWarnings: ExpiredSurveyDocument[] = [];
  expiryWarningsError = false;

  /** Used by the table to lock only values included in the saved draft. */
  readonly isDraftFieldLocked = (item: any, field: string): boolean =>
    this.lockedDraftFields.has(
      this.draftFieldKey(String(item.productId ?? item.id ?? ''), field),
    );

  constructor(
    private authService: AuthService,
    private modalService: ModalService,
    private router: Router,
    @Inject(PLATFORM_ID) private platformId: Object,
    private apiService: ApiService,
    private dailyReportService: DailyReportsService,
    private constraintsService: ColumnConstraintsService,
    private pdfReports: PdfReportService,
    private branchAccountReader: BranchAccountReaderService,
    private dailyReportTransactions: DailyReportTransactionService,
    private dailyReportCalculator: DailyReportCalculatorService,
    private inventoryTransfers: InventoryTransferService,
    private branchPageData: BranchPageDataService,
    private adminBranchView: AdminBranchViewService,
    private productsReader: ProductsReaderService,
    private preOrdersReader: BranchPreOrdersReaderService,
    private orderDraftStorage: OrderDraftStorageService,
    private surveyService: SurveyService,
  ) {
    this.version = environment.version;

    this.isReadDailyMode = false;
    // initializeApp(environment.firebase);
  }

  isFetchingData: boolean = false;

  async loadConstraintDataFromFirestore(): Promise<void> {
    if (this.isFetchingData) return;

    this.isFetchingData = true;
    // اسم مجموعة البيانات في Firestore (تأكد من مطابقة الاسم لديك)
    // const rulesCollection = collection(this.apiService.db, 'column_constraints');

    try {
      const constraints: QueryConstraint[] = [
        or(
          and(
            where('action', '==', 'weekly_quota'),
            where('branchId', '==', this.branch.id),
          ),
          and(
            where('action', 'in', ['max_value', 'default_value', 'lock']),
            where('branchIds', 'array-contains', this.branch.id),
          ),
        ) as unknown as QueryConstraint, // تحويل النوع ليتوافق مع TypeScript
      ];

      const snapshot = await this.apiService.getData(
        'column_constraints',
        constraints,
      );

      if (snapshot && !snapshot.empty) {
        const rulesList: RulePayload[] = [];

        snapshot.docs.forEach((doc) => {
          const data = { id: doc.id, ...doc.data() } as unknown as RulePayload;
          rulesList.push(data);
        });

        this.onDataReceived(rulesList);
      }
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      this.isFetchingData = false; // إعادة ضبط الحالة بعد الانتهاء
    }

    //     // الاستماع للبيانات في الوقت الفعلي (Real-time)
    //    from(getDocs(rulesCollection)).pipe(
    //   map(snapshot =>
    //     // استخراج البيانات وتمرير الـ id الخاص بكل Document
    //     snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as unknown as RulePayload))
    //   )
    // ).subscribe({
    //   next: (data: RulePayload[]) => {
    //     console.log("البيانات المجلوبة مرة واحدة:", data);

    //     // إرسال البيانات مباشرة إلى دالة onDataReceived
    //     this.onDataReceived(data);
    //     this.isLoading = false;
    //   },
    //   error: (err) => {
    //     console.error('خطأ أثناء جلب البيانات من Firestore:', err);
    //     this.isLoading = false;
    // }
    // });
  }

  // ==========================================
  // 1. دالة للتحقق مما إذا كان تاريخ تحديث الكوتة في أسبوع سابق أم لا
  // ==========================================
  isNewWeek(lastUpdateDateStr: string | Date | any): boolean {
    if (!lastUpdateDateStr) return false;

    let lastUpdate: Date;
    if (
      lastUpdateDateStr.toDate &&
      typeof lastUpdateDateStr.toDate === 'function'
    ) {
      lastUpdate = lastUpdateDateStr.toDate(); // في حال كان Firestore Timestamp
    } else {
      lastUpdate = new Date(lastUpdateDateStr);
    }

    const now = new Date();

    // الحصول على بداية الأسبوع الحقيقي (مثلاً يوم السبت عند الساعة 00:00:00)
    // يمكنك تغيير Day == 6 إلى 0 إذا كان بداية أسبوعك الأحد
    const startOfCurrentWeek = new Date(now);
    const dayOfWeek = now.getDay(); // 0 = Sunday, 6 = Saturday
    const diffToStart = (dayOfWeek + 1) % 7; // إرجاع المسافة ليوم السبت
    startOfCurrentWeek.setDate(now.getDate() - diffToStart);
    startOfCurrentWeek.setHours(0, 0, 0, 0);

    // إذا كان آخر تحديث قبل بداية هذا الأسبوع، يُعتبر أسبوعاً جديداً
    return lastUpdate < startOfCurrentWeek;
  }

  // ==========================================
  // 2. دالة جلب بيانات الحصة الأسبوعية للمنتج مع التصفير الأسبوعي
  // ==========================================
  getWeeklyQuotaConfig(
    productId: string,
  ): {
    amount: number;
    used: number;
    remaining: number;
    updateAt: string;
  } | null {
    if (!this.weeklyQuotaRules || this.weeklyQuotaRules.length === 0)
      return null;

    for (const rule of this.weeklyQuotaRules) {
      if (
        rule.action === 'weekly_quota' &&
        rule.branchId === this.branch.id &&
        rule.products
      ) {
        const prod = rule.products.find((p: any) => p.productId === productId);
        if (prod) {
          let currentUsed = prod.used || 0;

          const lastUpdate = prod.updatedAt || rule.updateAt;

          // إذا دخلنا أسبوع جديد، نعتبر الكمية المستخدمة الضمنية هي 0
          if (rule.updateAt && this.isNewWeek(lastUpdate)) {
            currentUsed = 0;
          }

          const remaining = prod.amount - currentUsed;
          return {
            amount: prod.amount,
            used: currentUsed,
            remaining: remaining > 0 ? remaining : 0,
            updateAt: rule.updateAt,
          };
        }
      }
    }

    return null;
  }

  // ==========================================
  // 3. دالة التحقق عند إدخال وجبة الموظف staffMeal
  // ==========================================
  validateStaffMealQuota(
    event: Event,
    i: number,
    subProduct?: any,
    productUnit?: any,
  ) {
    const item = this.combinedData[i];
    const productId = subProduct ? subProduct.productId : item.itemId;
    const inputVal =
      Number(
        subProduct ? item.products[subProduct.i].staffMeal : item.staffMeal,
      ) || 0;

    const quota = this.getWeeklyQuotaConfig(productId);

    if (quota) {
      // إذا تجاوزت الكمية المتبقية
      if (inputVal > quota.remaining) {
        const modalRef = this.modalService.open(AlertDialogComponent, {
          text: `عذراً! الكمية المدخلة (${inputVal}) تتجاوز المتبقي من الحصة الأسبوعية (${quota.remaining}).
إجمالي الحصة: ${quota.amount} | المستخدم سابقاً هذا الأسبوع: ${quota.used}`,
        });

        this.isModalOpen = true;

        const reset = () => {
          if (subProduct) {
            item.products[subProduct.i].staffMeal = '';
          } else {
            item.staffMeal = '';
          }
          item.closeStock = this.calculateClosingStock(
            item,
            undefined,
            productUnit,
          );
          this.isModalOpen = false;
        };

        modalRef.result.then(reset).catch(reset);
        return;
      }
    }

    // إذا كانت الكمية صحيحة، يعاد حساب المتبقي من المخزون المغلق
    item.closeStock = this.calculateClosingStock(item, undefined, productUnit);
  }

  /**
   * 1. دالة للحصول على الحد الأقصى المسموح به لخيار معين
   * تعيد الرقم المسموح أو null إذا لم يكن هناك حد أقصى
   */
  getMaxValue(
    itemId: string,
    columnName: string,
    currentBranchId: string,
  ): number | null {
    if (!this.maxValueRules || this.maxValueRules.length === 0) {
      return null;
    }

    // البحث في قواعد الحد الأقصى (maxValueRules)
    for (const rule of this.maxValueRules) {
      // التحقق من الفرع: (إما محدد في القائمة أو [] وتفهم أنها لكل الفروع)
      const matchesBranch =
        rule.branchIds.length === 0 || rule.branchIds.includes(currentBranchId);

      if (matchesBranch) {
        // البحث عن الصنف
        const matchedItem = rule.items.find((item) => item.itemId === itemId);

        if (
          matchedItem &&
          matchedItem.columns &&
          matchedItem.columns[columnName] !== undefined
        ) {
          return matchedItem.columns[columnName]!;
        }
      }
    }

    return null; // لا يوجد حد أقصى لهذا العمود
  }

  /**
   * 2. دالة تُستدعى عند تغيير القيمة (On Input/Change) لمنع تجاوز الحد الأقصى
   */
  validateMaxValue(
    event: Event,
    itemId: string,
    columnName: string,
    currentBranchId: string,
  ) {
    const inputElement = event.target as HTMLInputElement;
    const max = this.getMaxValue(itemId, columnName, currentBranchId);

    if (max !== null) {
      const enteredValue = Number(inputElement.value);

      // إذا تجاوز المستخدم الحد الأقصى، يتم إرجاع القيمة تلقائياً للحد الأقصى
      if (enteredValue > max) {
        inputElement.value = max.toString();

        // يمكنك إظهار تنبيه أو رسالة خطأ هنا
        console.warn(
          `عفواً، الحد الأقصى المسموح به لـ ${columnName} هو ${max}`,
        );
      }
    }
  }

  /**
   * دالة تفحص ما إذا كان المدخل مقفلاً أم لا
   */
  isColumnLocked(
    itemId: string,
    columnName: string,
    currentDate: string,
  ): boolean {
    if (!this.lockRules || this.lockRules.length === 0) {
      return false; // إذا لم توجد قواعد قفل، لا تقفل أي شيء
    }

    // البحث في جميع قواعد القفل (lockRules)
    return this.lockRules.some((rule) => {
      // 1. التحقق من الفرع: (إما الفرع محدد في القائمة أو المصفوفة فارغة وتعني جميع الفروع)
      const matchesBranch =
        rule.branchIds.length === 0 || rule.branchIds.includes(this.branch.id);

      // 2. التحقق من التاريخ: (إما التاريخ محدد في القائمة أو المصفوفة فارغة وتعني جميع التواريخ)
      const matchesDate =
        rule.dates.length === 0 || rule.dates.includes(currentDate);

      if (!matchesBranch || !matchesDate) {
        return false;
      }

      // 3. التحقق من الصنف والعمود المطلوب داخل قائمة العناصر
      const matchedItem = rule.items.find((item) => item.itemId === itemId);
      if (matchedItem) {
        return matchedItem.columns.includes(columnName);
      }

      return false;
    });
  }

  onDataReceived(rulesData: RulePayload[]) {
    // تفريغ القوائم أولاً
    this.lockRules = [];
    this.defaultValueRules = [];
    this.maxValueRules = [];

    // تصنيف وتخزين كل عنصر في متغيره الخاص
    rulesData.forEach((rule) => {
      switch (rule.action) {
        case 'lock':
          this.lockRules.push(rule as LockRulePayload);
          break;

        case 'default_value':
          this.defaultValueRules.push(rule as DefaultValueRulePayload);
          break;

        case 'max_value':
          this.maxValueRules.push(rule as MaxValueRulePayload);
          break;

        case 'weekly_quota':
          this.weeklyQuotaRules.push(rule as WeeklyQuotaRule);
          break;

        default:
          console.warn('Unknown action type:', rule);
      }
    });

    // طباعة للتحقق
  }

  async ngOnInit(): Promise<void> {
    if (isPlatformBrowser(this.platformId)) {
      this.currentTimestamp = Timestamp.now();
      await this.getBranch();
      await this.refreshExpiryWarnings();
      // A branch tab may remain open across a scheduled midnight.
      this.surveyCheckTimer = setInterval(() => {
        this.orderDeadlineNow = new Date();
        void this.checkScheduledSurveys();
        void this.refreshExpiryWarnings();
        if (
          this.blockedTransferDate &&
          this.blockedTransferUntil <= Date.now()
        ) {
          void this.initDaily();
        }
      }, 60_000);
    }
  }

  @HostListener('document:visibilitychange')
  onSurveyVisibilityChange(): void {
    if (document.visibilityState === 'visible') {
      this.orderDeadlineNow = new Date();
      void this.checkScheduledSurveys();
      void this.refreshExpiryWarnings();
      if (this.blockedTransferDate && this.blockedTransferUntil <= Date.now()) {
        void this.initDaily();
      }
    }
  }

  @HostListener('window:focus')
  onSurveyWindowFocus(): void {
    void this.checkScheduledSurveys();
    void this.refreshExpiryWarnings();
  }

  private async refreshExpiryWarnings(): Promise<void> {
    if (
      this.checkingExpiryWarnings ||
      !this.branch?.id ||
      !isPlatformBrowser(this.platformId) ||
      document.visibilityState !== 'visible'
    )
      return;
    this.checkingExpiryWarnings = true;
    try {
      this.expiryWarnings = await this.surveyService.getBranchExpiryWarnings(
        this.branch.id,
      );
      this.expiryWarningsError = false;
    } catch (error) {
      console.error('Unable to load branch document expiry warnings:', error);
      this.expiryWarningsError = true;
    } finally {
      this.checkingExpiryWarnings = false;
    }
  }

  /**
   * Redirects signed-in branch accounts when a scheduled survey requires attention.
   * 1. Skip background checks for administrators and inactive browser views.
   * 2. Read survey access and the current ban, then open the existing survey page when needed.
   */
  private async checkScheduledSurveys(): Promise<void> {
    // STEP 1: Branch mode on an administrator account remains optional for surveys.
    if (
      this.checkingSurveys ||
      this.isAdminAccount ||
      !this.branch?.id ||
      !isPlatformBrowser(this.platformId) ||
      document.visibilityState !== 'visible'
    )
      return;
    this.checkingSurveys = true;
    try {
      // STEP 2: Branch accounts retain their existing mandatory survey flow.
      const access = await this.surveyService.getBranchSurveyState(
        this.branch.id,
      );
      if (access.banMessage || access.blocked || access.required.length) {
        await this.router.navigate(
          [activityPath('branch/surveys', this.router.url)],
          {
            queryParams: { returnUrl: activityPath('branch', this.router.url) },
          },
        );
      }
    } catch (error) {
      console.error('Unable to check scheduled surveys:', error);
    } finally {
      this.checkingSurveys = false;
    }
  }

  /**
   * Saves edits to an existing order only after its receipt statuses are complete.
   * 1. Reject incomplete receipt choices before preparing any writes.
   * 2. Stage the changed rows and order summary in one batch.
   * 3. Commit the batch, then clear the local draft on success.
   */
  async saveUpdates() {
    if (!(await this.maySaveOrderDate())) return;
    // STEP 1: Never mark a previous order complete while a receipt choice is blank.
    if (
      this.selectedType?.id !== this.reportMonthlyTypeId &&
      !this.hasCompleteReceiptStatuses()
    ) {
      alert('أكمل حالة الاستلام لجميع الأصناف المطلوبة قبل حفظ التعديلات.');
      return;
    }
    if (this.ordersToUpdate.length === 0 || !this.isUpdateEnabled()) return;

    // STEP 2: Prepare the changed order rows and summary together.
    this.isLoading = true;
    const batch = writeBatch(this.apiService.db);
    const orderRef = doc(
      this.apiService.db,
      collectionNames.orders,
      this.selectedPreOrder.id,
    );

    // const productRef = doc(db, "branchesOrders", element.id);
    // Loop over the orders to update

    // ✅ Corrected document path for updating
    const docRef2 = doc(
      this.apiService.db,
      'orderUpdates',
      this.orderUpdates.id,
    );

    batch.update(
      docRef2,
      withActivityId({
        updatedAt: Timestamp.now(),
      }),
    );

    for (const element of this.ordersToUpdate) {
      const productRef = doc(
        this.apiService.db,
        collectionNames.branchesOrders,
        element.id,
      );

      // Exclude the 'id' field from the update data using destructuring
      const { id, ...updatedData } = element; // This removes `id` from the object

      try {
        // Add the update operation to the batch
        batch.update(productRef, withActivityId(updatedData));
        // Find the index of the selected order
        const orderIndex = this.preOrders.findIndex(
          (order: any) => order.id === this.selectedPreOrder.id,
        );

        if (orderIndex !== -1) {
          // Update the status of the found order to '1'
          const e = {
            ...this.preOrders[orderIndex], // Keep existing properties
            status: '1', // Update status
          };
          this.preOrders[orderIndex] = e;
          this.selectedPreOrder = e;
        }
      } catch (e) {
        console.error('Error preparing batch update for order:', e);
      }
    }

    try {
      const currentTimestamp = new Date();
      const s = {
        status: '1',
        updatedFromUser: serverTimestamp(),
      };
      batch.update(orderRef, withActivityId(s));
      // STEP 3: Only a committed batch completes the order and clears its draft.
      await batch.commit();
      this.ordersToUpdate = [];
      this.updateOrderDraftAfterSuccessfulWrite();

      if (this.selectedPreOrder) {
        // تحديث الكائن المختار
        this.selectedPreOrder = {
          ...this.selectedPreOrder,
          status: '1',
          updatedFromUser: currentTimestamp, // نحدثه في الذاكرة بوقت الجهاز الحالي
        };

        // تحديث المصفوفة الأصلية لضمان مزامنة البيانات في القائمة
        const index = this.preOrders.findIndex(
          (o: any) => o.id === this.selectedPreOrder.id,
        );
        if (index !== -1) {
          this.preOrders[index] = { ...this.selectedPreOrder };
        }
      }

      alert('يعطيك العافية تم التحديث بنجاح');
    } catch (e) {
      console.error('Error committing batch update:', e);
    } finally {
      this.isLoading = false;
    }
  }

  /// Add
  async addOrders(newProducts = false) {
    if (this.ordersToAdd.length === 0) return;
    if (!(await this.maySaveOrderDate())) return;

    this.isLoading = true;
    // const db = getFirestore();
    const batch = writeBatch(this.apiService.db); // Initialize batch

    try {
      // 1. Add all order items
      this.ordersToAdd.forEach((element: any) => {
        const orderRef = doc(
          collection(this.apiService.db, collectionNames.branchesOrders),
        ); // Auto-generate ID
        batch.set(
          orderRef,
          withActivityId({
            branchId: this.branch.id,
            productId: element.productId,
            typeId: this.selectedType.id,
            qnt: element.qnt,
            qntF: element.qntF,
            city: this.branch.data.city,

            status: '0',
            createdAt: this.selectedDate, // Better than manual timestamp
          }),
        );
      });

      if (newProducts === false) {
        // ✅ Corrected document path for updating
        const docRef2 = doc(
          this.apiService.db,
          'orderUpdates',
          this.orderUpdates.id,
        );

        batch.update(
          docRef2,
          withActivityId({
            updatedAt: Timestamp.now(),
          }),
        );

        // 2. Add the summary document
        const summaryRef = doc(
          collection(this.apiService.db, collectionNames.orders),
        );
        batch.set(
          summaryRef,
          withActivityId({
            status: 0,
            branchId: this.branch.id,
            city: this.branch.data.city,
            typeId: this.selectedType.id,
            // qntNumber: this.ordersToAdd.length,
            createdAt: this.selectedDate, // Server-side timestamp
          }),
        );
      }

      // 3. Execute everything as a single batch
      await batch.commit(); // Single network call
      this.ordersToAdd = [];
      this.updateOrderDraftAfterSuccessfulWrite();
      // alert('All orders added successfully in one operation!');
      alert('يعطيك العافية تم الارسال بنجاح');
      await this.getBranch();
      // window.location.reload()
    } catch (e) {
      console.error('Batch write failed: ', e);
      alert('No orders were added. Please try again.');
    } finally {
      this.isLoading = false;
    }
  }
  /**
   * Loads the selected branch and its current order data.
   * 1. Resolve the authenticated branch or the administrator's selected branch and display mode.
   * 2. Read the current branch record and load order types and products.
   * 3. Initialize daily or standard order data and its rules.
   */
  async getBranch() {
    this.isLoading = true;
    try {
      // STEP 1: Resolve the branch associated with the current account.
      const user = await this.authService.getCurrentUser();
      if (user) {
        if (this.authService.isAdmin(user)) {
          const branchStr = activityStorage.getItem('selectedBranch');

          if (branchStr) {
            try {
              const parsed = JSON.parse(branchStr);
              if (
                !parsed ||
                typeof parsed.id !== 'string' ||
                typeof parsed.name !== 'string'
              ) {
                throw new Error('Invalid selected branch.');
              }
              // NOTE: The dashboard selection is a cached summary without display settings.
              const branchSnapshot = await getDoc(
                doc(this.apiService.db, collectionNames.branches, parsed.id),
              );
              if (!branchSnapshot.exists())
                throw new Error('Selected branch no longer exists.');
              this.branch = {
                id: branchSnapshot.id,
                data: branchSnapshot.data(),
              };
              this.isAdminAccount = true;
              // NOTE: Returning from surveys keeps branch mode; a new dashboard selection starts in admin mode.
              if (this.adminBranchView.branchId !== branchSnapshot.id) {
                this.adminBranchView.selectBranch(branchSnapshot.id);
              }
              this.isAdmin = this.adminBranchView.adminMode;
            } catch (e) {
              console.error('Invalid JSON in localStorage:', e);
              await this.router.navigate([
                activityPath('dashboard', this.router.url),
              ]);
              return;
            }
          } else {
            await this.router.navigate([
              activityPath('dashboard', this.router.url),
            ]);
            return;
          }
        } else {
          const name = user.email?.split('@')[0];
          if (!name) throw new Error('Account email is missing.');
          this.branch = await this.getRelatedBranche(name);
          if (!this.branch)
            throw new Error('No branch is linked to this account.');
        }

        this.watchTransfers();

        // STEP 2: Load the current branch's order context.
        await this.getTypes();
        await this.getProducts();
        await this.getAllowableEdits();

        // STEP 3: Prepare the selected order mode and applicable rules.
        if (this.selectedType.id == '5') {
          await this.initDaily();
          // this.getConstraintsOnce();
        } else {
          await Promise.all([
            this.loadOrderDeadline(),
            this.getDatesToAdd(),
            this.getPreOrders(),
            this.getSettings(),
          ]);

          this.preOrders.forEach((pre: any) => {
            // console.log("pre", pre);
            // console.log("pre", pre.createdAt);
            // console.log("pre", pre.createdAt.toDate());

            this.datesToAdd.forEach((date: any, index: number) => {
              if (
                date.createdAt.toDate().toISOString().split('T')[0] ==
                pre.createdAt.toDate().toISOString().split('T')[0]
              ) {
                this.datesToAdd.splice(index, 1);
              }
            });
          });
          const firstAvailableOrder = this.preOrders.find((order: any) => !this.isOrderDateExpired(order.createdAt));
          if (firstAvailableOrder && !this.orderDeadlineLoading) {
            this.selectedPreOrder = firstAvailableOrder;
            this.selectedDate = firstAvailableOrder.createdAt;
            // console.log(this.preOrders[0]);

            await this.onSelectDate(this.selectedPreOrder);
          } else {
            this.selectedPreOrder = null;
          }
          this.combineDataWithOrders();
        }

        if (this.selectedType.id == '5') {
          await this.loadConstraintDataFromFirestore();
          this.applyDefaultValuesAndRecalculate(this.branch.id);
        }
        this.isLoading = false;
      } else {
        this.router.navigate([activityPath('login', this.router.url)]);
      }
    } catch (error) {
      console.error('Unable to initialize branch:', error);
      alert('تعذر تحميل بيانات الفرع. أعد المحاولة.');
    } finally {
      this.isLoading = false;
    }
  }
  async getTypes(): Promise<void> {
    this.types = await this.branchPageData.loadOrderTypes();

    if (environment.enabledDaily && environment.production == false) {
      // this.types = [{ id: '5', name: "الجرد اليومي", name_en: 'Daily' }, ...this.types];
      // this.types.push({ id: '5', name: "الجرد اليومي", name_en: 'Daily' })
    }

    // this.types.push({ id:'5', name: "الجرد اليومي", name_en: 'Daily' })
    this.selectedType = this.types[0];

    // if (this.types.length > 0) {
    //   this.selectedType = this.types[0];
    // }
  }
  async getPreOrders() {
    const city = this.branch.data.city;
    const typeId = this.selectedType.id;
    const result = await this.preOrdersReader.load(
      city,
      typeId,
      this.branch.id,
    );
    this.orderUpdates = result.update;
    this.preOrders = result.orders;

    console.log('pre', this.preOrders);

    if (this.preOrders.length > 0) {
      this.selectedPreOrder = this.preOrders[0].createdAt;
    }

    // const constraints = [
    //   where("branchId", "==", this.branch.id),
    //   where("typeId", "==", this.selectedType.id),
    //   orderBy("createdAt", "desc")
    // ];
    // const snapshot = await this.apiService.getData(collectionNames.orders, constraints)
    // this.preOrders = snapshot.docs.map(doc => ({
    //   id: doc.id,
    //   name: doc.data()['name'],
    //   status: doc.data()['status'],
    //   createdAt: doc.data()['createdAt']
    // }));
    // const date = new Date()
    // const currentDateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    // this.ifCurrentDateInPreOrders1 = this.preOrders.some((o: any) => {
    //   const orderDate = o.createdAt.toDate();
    //   const orderDateStr = `${orderDate.getFullYear()}-${String(orderDate.getMonth() + 1).padStart(2, '0')}-${String(orderDate.getDate()).padStart(2, '0')}`;
    //   return orderDateStr === currentDateStr;
    // });
  }
  async getProducts() {
    const city = this.branch.data.city;
    const typeId = this.selectedType.id;

    // const productsInfo = this.productService.getProductsFromLocal(city, typeId);

    const allProducts: any[] = await this.productsReader.loadForCityAndType(
      city,
      typeId,
    );

    this.data = allProducts.filter((product) => {
      // 1. التأكد من أن الحقل موجود وأنه مصفوفة
      const showOn = product.showOn;

      // 2. إذا كان الحقل غير موجود أو المصفوفة فارغة، اعرض المنتج (حسب رغبتك)
      if (!showOn) {
        return true;
      }
      if (Array.isArray(showOn) && showOn.length === 0) {
        return false;
      }

      // 3. إذا كان الحقل عبارة عن مصفوفة، نتحقق من القيم داخلها
      if (Array.isArray(showOn)) {
        // التحقق إذا كانت تحتوي على '*' أو تحتوي على معرف الفرع الحالي
        return showOn.includes('*') || showOn.includes(this.branch.id);
      }

      // 4. حالة احتياطية: إذا كان showOn نصاً عادياً وليس مصفوفة (للتوافق مع البيانات القديمة)
      return showOn === '*' || showOn === this.branch.id;
    });

    // تطبيق شرط العرض مع مراعاة عدم وجود الحقل
    // this.data = allProducts.filter(product => {
    //   // 1. إذا كان الحقل غير موجود أصلاً (undefined)
    //   // 2. أو إذا كان يساوي '*'
    //   if (!product.showOn || product.showOn === '*') {
    //     return true;
    //   }

    //   // 3. إذا كان الحقل موجوداً، نتحقق من وجود معرف الفرع بداخله
    //   return product.showOn.includes(this.branch.id);
    // });

    // this.data = await this.productsServices.getProducts(city, typeId, productUpdates, this.apiService)

    // const productsInfo = this.productsServices.getProductsFromLocal(city, typeId);

    // const shouldFetchFromServer = !productsInfo ||
    //   await this.productsServices.compareDate(city, typeId, productsInfo.fetchedAt, this.apiService);

    // console.log('shouldFetchFromServer', shouldFetchFromServer);

    // if (shouldFetchFromServer) {
    //   const constraints = [
    //     where("city", "==", city),
    //     where("typeId", "==", typeId),
    //     orderBy("createdAt", "asc")
    //   ];

    //   const snapshot = await this.apiService.getData(collectionNames.products, constraints);

    //   this.data = snapshot.docs.map(doc => {
    //     return {
    //       id: doc.id,
    //       name: doc.data()['name'],
    //       unit: doc.data()['unit'],
    //       unitF: doc.data()['unitF'],
    //     };
    //   });

    //   console.log("products get from server");

    //   // Save new products to local
    //   this.productsServices.updateProductInLocal(this.data, city, typeId);
    // } else {
    //   console.log("products get from Local");

    //   this.data = productsInfo.products;
    // }
  }

  async getDatesToAdd(): Promise<void> {
    this.datesToAdd = await this.branchPageData.loadAllowedOrderDates(
      this.selectedType.id,
      this.branch.data.city,
    );
  } /** Loads the branch attached to an account through the branches data layer. */
  async getRelatedBranche(name: string) {
    return this.branchAccountReader.findByAccountName(name);
  }
  async getSettings(): Promise<void> {
    try {
      this.isOn = await this.branchPageData.loadOrderTypeOpenState(
        this.selectedType.id,
      );
    } catch (error) {
      console.error('Error fetching settings:', error);
    }
  }
  isItemLocked(productId: string): boolean {
    return ConstraintChecker.isLocked(
      this.constraints,
      this.selectedDate,
      this.branch.id,
      productId,
    );
  }

  /** Administrator mode may edit manual daily fields despite branch lock rules. */
  isDailyManualFieldDisabled(
    itemId: string,
    columnName: 'staffMeal' | 'transfer',
    currentDate: string,
  ): boolean {
    if (this.isAdmin) return false;
    return (
      this.isDisabledDailyField() ||
      (columnName === 'staffMeal' && this.isItemLocked(itemId)) ||
      this.isColumnLocked(itemId, columnName, currentDate)
    );
  }
  applyDefaultValuesToCombinedData(): void {
    if (!this.combinedData || !this.combinedData.length) return;

    this.combinedData.forEach((parentItem, index) => {
      // 1. التعامل مع المنتجات الرئيسية التي تملك منتجات فرعية (subProducts)
      if (parentItem.products && parentItem.products.length > 0) {
        parentItem.products.forEach((subProduct: any, subIndex: number) => {
          this.processItemDefaultValues(subProduct, index, {
            i: subIndex,
            subProduct,
          });
        });
      } else {
        // 2. التعامل مع المنتجات العادية/المفردة
        this.processItemDefaultValues(parentItem, index);
      }
    });
  }

  // دالة مساعدة معالجة وإسناد القيم + استدعاء المعادلة
  private processItemDefaultValues(
    item: any,
    index: number,
    extraData?: any,
  ): void {
    const pId = item.productId || item.id || item._id;

    ['staffMeal', 'transfer', 'dameged', 'freeIncrease'].forEach((col) => {
      if (col === 'transfer') return; // Branch transfers require a recipient and an explicit acceptance.
      const defaultConfig = ConstraintChecker.getDefaultValue(
        this.constraints,
        this.selectedDate,
        this.selectedType?.id, // معرف الفرع الحالي
        pId,
        col,
      );

      if (defaultConfig) {
        const qntValue = defaultConfig.qnt;

        // تعيين null إذا كانت 0 لتظهر فارغة، وإلا إسناد الرقم
        const finalValue =
          qntValue === 0 || qntValue === null || qntValue === undefined
            ? null
            : qntValue;

        // تطبيق القيمة إذا كانت متغيرة أو جديدة
        if (item[col] !== finalValue) {
          item[col] = finalValue;

          // استدعاء الدالة لتحديث الحسابات والمعادلات فوراً إذا كانت هناك قيمة مدخلة
          if (finalValue !== null) {
            if (extraData) {
              this.onQuantityChange(col, item, index, extraData, false);
            } else {
              this.onQuantityChange(col, item, index, null, false);
            }
          }
        }
      }
    });
  }
  ngOnDestroy(): void {
    this.stopIncomingTransfers?.();
    this.stopOutgoingTransfers?.();
    if (this.outgoingVisibilityTimer) clearTimeout(this.outgoingVisibilityTimer);
    if (this.surveyCheckTimer) clearInterval(this.surveyCheckTimer);
    if (this.sub) this.sub.unsubscribe();
  }

  async getBranchOrders(startTimestamp: Timestamp, endTimestamp: Timestamp) {
    const constraints = [
      where('branchId', '==', this.branch.id),
      where('createdAt', '>=', startTimestamp),
      where('createdAt', '<=', endTimestamp),
      orderBy('createdAt', 'asc'),
    ];
    const snapshot = await this.apiService.getData(
      collectionNames.branchesOrders,
      constraints,
    );
    return snapshot.docs.map((doc) => ({
      id: doc.id,
      productId: doc.data()['productId'],
      qnt: doc.data()['qnt'],
      qntF: doc.data()['qntF'],
      qntNotRequirement: doc.data()['qntNotRequirement'],
      status: doc.data()['status'],
      isCashEnabled: doc.data()['isCashEnabled'],
      cashValue: doc.data()['cashValue'],
      createdAt: doc.data()['createdAt'],
    }));
  }
  /// On Events
  onQntFChange(item: any) {
    this.markDraftFieldChanged(item, 'qntF');
    if (this.checkIfHasEmptyOrder() == true || this.isToAddMode === true) {
      this.addToOrdersToAdd(item);
    } else {
      this.addToOrdersToUpdate(item);
    }
  }
  onQntChange(i: any, item: any) {
    if (
      this.isPositiveNumber(this.combinedData[i].qnt) &&
      this.combinedData[i].qnt > 9
    ) {
      const confirmed = confirm(
        `    انت صاحي متأكد الكمية ${this.combinedData[i].qnt}صحيحة ؟`,
      );
      if (!confirmed) {
        this.combinedData[i].qnt = '';
        return;
      }
    }
    this.markDraftFieldChanged(item, 'qnt');
    if (this.checkIfHasEmptyOrder() == true || this.isToAddMode === true) {
      this.addToOrdersToAdd(item);
    } else {
      this.addToOrdersToUpdate(item);
    }
  }
  async onSelectDate(order: any) {
    if (this.orderDeadlineLoading || this.isOrderDateExpired(order?.createdAt)) return;
    this.selectedPreOrder = order;

    const selectedTimestamp = this.selectedPreOrder.createdAt;
    this.isLoading = true;
    try {
      // Convert selected Timestamp to start and end of day
      const selectedDate = selectedTimestamp.toDate();

      // Start of day (00:00:00.000 UTC)
      const startOfDay = new Date(selectedDate);
      startOfDay.setUTCHours(0, 0, 0, 0);
      const startTimestamp = Timestamp.fromDate(startOfDay);

      // End of day (23:59:59.999 UTC)
      const endOfDay = new Date(selectedDate);
      endOfDay.setUTCHours(23, 59, 59, 999);
      const endTimestamp = Timestamp.fromDate(endOfDay);

      // Get orders for the selected date
      this.branchOrders = await this.getBranchOrders(
        startTimestamp,
        endTimestamp,
      );
      if (this.orderDeadlineLoading || this.isOrderDateExpired(selectedTimestamp)) return;

      // Update combined data with orders from selected date

      this.combineDataWithOrders();
      this.isPreSent = this.preOrders.some((o: any) => o.id != -1);
      this.selectedDate = selectedTimestamp;
      this.isToAddMode = false;
      this.ordersToAdd = [];
      this.ordersToUpdate = [];
      this.restoreOrderDraft();

      // this.combinedData = this.combinedData.slice(0, 1);
    } catch (error) {
      console.error('Error selecting date:', error);
    } finally {
      this.isLoading = false;
    }
  }
  onStatusChange(order: any) {
    if (order.status == '3') {
      return;
    }
    this.markDraftFieldChanged(order, 'status');
    const { qntNotRequirement, ...orderWithoutQntNotRequirement } = order;
    this.addToOrdersToUpdate(orderWithoutQntNotRequirement);
  }
  onUnitChange(order: any) {
    this.addToOrdersToAdd(order);
  }
  onUnitFChange(order: any) {
    this.addToOrdersToAdd(order);
  }
  async onSelectTypeChange() {
    this.isLoading = true;
    this.preOrders = [];
    this.selectedPreOrder = null;
    this.branchOrders = [];
    this.combinedData = [];
    this.selectedDate = null;
    this.orderDeadlineDays = null;
    this.orderDeadlineLoading = this.selectedType.id !== '5';

    if (this.selectedType.id != '5') {
      await Promise.all([
        this.loadOrderDeadline(),
        this.getDatesToAdd(),
        this.getProducts(),
        this.getPreOrders(),
        this.getSettings(),
      ]);

      if (this.preOrders.length > 0) {
        // this.selectedPreOrder = order

        const selectedTimestamp = this.preOrders[0].createdAt;
        this.isLoading = true;
        try {
          await Promise.all([
            this.getDatesToAdd(),
            this.getProducts(),
            this.getPreOrders(),
            this.getSettings(),
          ]);

          this.preOrders.forEach((pre: any) => {
            this.datesToAdd.forEach((date: any, index: number) => {
              if (
                date.createdAt.toDate().toISOString().split('T')[0] ==
                pre.createdAt.toDate().toISOString().split('T')[0]
              ) {
                this.datesToAdd.splice(index, 1);
              }
            });
          });
          const firstAvailableOrder = this.preOrders.find((order: any) => !this.isOrderDateExpired(order.createdAt));
          if (firstAvailableOrder && !this.orderDeadlineLoading) {
            this.selectedPreOrder = firstAvailableOrder;
            this.selectedDate = firstAvailableOrder.createdAt;

            await this.onSelectDate(this.selectedPreOrder);
          } else {
            this.selectedPreOrder = null;
          }
          this.combineDataWithOrders();
          this.isLoading = false;

          // // Convert selected Timestamp to start and end of day
          // const selectedDate = selectedTimestamp.toDate();

          // // Start of day (00:00:00.000 UTC)
          // const startOfDay = new Date(selectedDate);
          // startOfDay.setUTCHours(0, 0, 0, 0);
          // const startTimestamp = Timestamp.fromDate(startOfDay);

          // // End of day (23:59:59.999 UTC)
          // const endOfDay = new Date(selectedDate);
          // endOfDay.setUTCHours(23, 59, 59, 999);
          // const endTimestamp = Timestamp.fromDate(endOfDay);

          // // Get orders for the selected date
          // this.branchOrders = await this.getBranchOrders(startTimestamp, endTimestamp);

          // // Update combined data with orders from selected date

          // console.log("rtrtr", selectedDate);
          // console.log("rtrtr2", startOfDay);
          // console.log("rtrtr3", endOfDay);

          // this.combineDataWithOrders();
          // this.isPreSent = this.preOrders.some((o: any) => o.id != -1);
          // // this.selectedDate = selectedTimestamp
          // this.isToAddMode = false
          // this.ordersToUpdate = []

          // // this.combinedData = this.combinedData.slice(0, 1);
        } catch (error) {
          console.error('Error selecting date:', error);
        } finally {
          this.isLoading = false;
        }
      }
    } else {
      this.data = null;
      await this.getProducts();
      await this.initDaily();
    }
    this.isLoading = false;
  }
  onInputQ($event: Event, _t50: number, item: any) {
    const newValue = ($event.target as HTMLInputElement).valueAsNumber;
    // throw new Error('Method not implemented.');

    this.markDraftFieldChanged(item, 'qntNotRequirement');
    this.addToOrdersToUpdate(item);
    // this.combinedData[_t50].qntNotRequirement = newValue
  }
  onSelectDateToAdd(arg0: any) {
    throw new Error('Method not implemented.');
  }
  ///Helpers
  isValidQuantity(value: any): boolean {
    return (
      value !== null &&
      value !== undefined &&
      !isNaN(parseFloat(value)) &&
      isFinite(value) &&
      parseFloat(value) >= 0
    );
  }
  validateQuantity(item: any, field: string): void {
    if (!this.isValidQuantity(item[field])) {
      item[field] = null; // Reset to invalid state
    }
  }
  /**
   * Checks whether the current order has every field needed for its send action.
   * 1. Keep the monthly quantity flow separate.
   * 2. Require a pending write and complete receipt choices for existing orders.
   * 3. Require quantities on every displayed row.
   */
  isFullFilled(): boolean {
    // STEP 1: Monthly orders have their existing quantity-only policy.
    // Preserve the existing monthly flow; its quantities are handled separately.
    if (this.selectedType && this.selectedType.id == 'WbAP06wLDRvZFTYUtkjU') {
      if (this.ordersToUpdate.length > 0 || this.ordersToAdd.length === 0)
        return false;
      return this.combinedData.every((d: any) => this.isPositiveNumber(d.qntF));
    }

    // A restored draft can contain edits to existing order rows. Those rows
    // are submitted through the existing update flow, not `addOrders()`.
    // Keep the send action unavailable unless there is a real pending write.
    // STEP 2: Existing orders cannot be completed with blank receipt choices.
    const hasNewOrders = this.ordersToAdd.length > 0;
    const hasSavableUpdates =
      this.ordersToUpdate.length > 0 &&
      this.isPreSent &&
      this.isUpdateEnabled();
    if (!hasNewOrders && !hasSavableUpdates) return false;

    // New-product rows continue to use their existing dedicated save action.
    // Do not let the send button silently ignore a mix of additions/updates.
    if (hasNewOrders && this.ordersToUpdate.length > 0) return false;
    // console.log(this.ordersToAdd);
    // console.log(this.combinedData);
    if (
      this.checkIfHasEmptyOrder() === false &&
      this.isToAddMode == false &&
      !hasSavableUpdates
    ) {
      return false;
    }

    if (!Array.isArray(this.combinedData)) {
      return false;
    }

    // Use every() instead of forEach for proper early termination
    // STEP 3: Quantity fields still have to be filled for all rows.
    const a = this.combinedData.every((d: any) => {
      return this.isPositiveNumber(d.qnt) && this.isPositiveNumber(d.qntF);
    });
    // console.log(a);
    return a;
  }

  /** Sends a complete new order or persists a validated existing order. */
  submitOrder(): void {
    if (!this.isFullFilled()) return;
    if (this.ordersToAdd.length > 0) {
      void this.addOrders();
      return;
    }

    if (
      this.ordersToUpdate.length > 0 &&
      this.isPreSent &&
      this.isUpdateEnabled()
    ) {
      void this.saveUpdates();
    }
  }
  isNumber(value: any): boolean {
    // Check for both number type and numeric string values
    return !isNaN(parseFloat(value)) && isFinite(value);
  }
  isPositiveNumber(value: any): boolean {
    if (!this.isNumber(value)) return false;
    const num = parseFloat(value);
    return num >= 0;
  }
  isItemInAdd(item: any): boolean {
    return this.ordersToAdd.some(
      (order: any) => order.productId === item.productId,
    );
  }
  getStatusColor(status: any): string {
    switch (status) {
      case '1':
        return '#9fff9f'; // تم استلامها
      case '2':
        return 'red'; // لم يتم استلامها
      case '3':
        return 'orange'; // كمية غير مطابقة
      // case '4': return 'blue';   // غير مطلوبة
      default:
        return 'white'; // Default color
    }
  }
  getOrder2(branchId: any, productId: any): any {
    return this.branchOrders.find(
      (order: any) => order.productId === productId,
    );
  }
  combineDataWithOrders() {
    this.combinedData = this.data.map((product: any) => {
      const order = this.branchOrders.find(
        (o: any) => o.productId === product.id,
      );
      if (order) {
        this.isPreSent = true;
      }
      const qnt = order?.qnt ?? '';
      const status = qnt == '0' ? '4' : (order?.status ?? '0');
      return {
        id: order?.id ?? -1,
        name: product.name,
        productId: product.id,
        qnt: qnt,
        qntF: order?.qntF ?? '',
        qntNotRequirement: order?.qntNotRequirement ?? false,
        unit: product?.unit ?? '',
        unitF: product?.unitF ?? '',
        status: status,
        isCashEnabled: order?.isCashEnabled ?? false,
        cashValue: order?.cashValue ?? 0,
      };
    });
  }
  firestoreTimestampToMilliseconds(firestoreTimestamp: any): number {
    const seconds = firestoreTimestamp.seconds || 0;
    const nanoseconds = firestoreTimestamp.nanoseconds || 0;
    return seconds * 1000 + nanoseconds / 1000000; // Convert to milliseconds
  }

  checkIfHasEmptyOrder() {
    return this.combinedData.some((e) => e.id === -1);
  }

  /**
   * Checks receipt choices for products included in the previous order.
   * 1. Ignore products added later and rows with no requested quantity.
   * 2. Require an explicit supported status for every requested row.
   */
  hasCompleteReceiptStatuses(): boolean {
    if (!Array.isArray(this.combinedData)) return false;

    // STEP 1: A new product has no earlier receipt to confirm.
    const requestedRows = this.combinedData.filter(
      (item: any) => item.id !== -1 && Number(item.qnt) > 0,
    );

    // STEP 2: Blank and default "0" choices are not completed statuses.
    return requestedRows.every((item: any) =>
      ['1', '2', '3', '4'].includes(String(item.status)),
    );
  }

  /**
   * Checks whether an existing order can be completed from its pending edits.
   * 1. Require explicit receipt choices for all previously requested products.
   * 2. Preserve the existing repeat-update rules for quantities and order types.
   */
  isUpdateEnabled(): boolean {
    // STEP 1: A first update must not bypass receipt-status completeness.
    if (!this.selectedPreOrder || !Array.isArray(this.combinedData))
      return false;
    if (
      this.selectedType?.id !== this.reportMonthlyTypeId &&
      !this.hasCompleteReceiptStatuses()
    )
      return false;

    // STEP 2: Apply the existing rules for later changes to this order.
    // All items must have status !== "0"
    if (!this.selectedPreOrder.hasOwnProperty('updatedFromUser')) {
      // الكود هنا سيعمل فقط إذا كان الحقل موجوداً فعلياً
      // console.log("NO EDITed");

      return true;
    }

    if (this.isSelectedTypeAllowed() && this.ordersToUpdate.length > 0) {
      return true;
    }

    if (!this.combinedData.every((e) => e.status != '0')) return false;

    if (this.selectedType.id == 'Ikt6pyFoTwvwn7GBIPvv') {
      const status3Items = this.combinedData.filter((e) => e.status == '1');
      return status3Items.every(
        (e) =>
          typeof e.qntNotRequirement === 'number' && e.qntNotRequirement > 0,
      );
    } else {
      // For items with status "3", validate qntNotRequirement
      const status3Items = this.combinedData.filter((e) => e.status == '3');
      return status3Items.every(
        (e) =>
          typeof e.qntNotRequirement === 'number' && e.qntNotRequirement > 0,
      );
    }
  }

  /**
   *  to check previous orders is all have complete change status
   */
  isChangeStatus() {
    const r = this.preOrders.some((e: any) => e.status != '1');
    return r;
  }

  isChangeStatus2(): boolean {
    if (!this.preOrders || this.preOrders.length === 0) {
      return false;
    }

    const getTime = (d: any) =>
      d?.toDate ? d.toDate().getTime() : new Date(d).getTime();

    // 🔥 إضافة : any للمتغيرين لتجنب خطأ ts(7006)
    const latestPreOrder = this.preOrders.reduce(
      (latest: any, current: any) => {
        return getTime(current.createdAt) > getTime(latest.createdAt)
          ? current
          : latest;
      },
    );

    return String(latestPreOrder.status) === '0';
  }
  /// Add local
  addToOrdersToAdd(order: any) {
    const existingProductIndex = this.ordersToAdd.findIndex(
      (p: any) => p.productId === order.productId,
    );
    if (existingProductIndex !== -1) {
      this.ordersToAdd[existingProductIndex] = order;
    } else {
      this.ordersToAdd.push(order);
    }
    this.isDraftSaved = false;
  }
  addToOrdersToUpdate(order: any) {
    const existingProductIndex = this.ordersToUpdate.findIndex(
      (p: any) => p.id === order.id,
    );
    if (existingProductIndex !== -1) {
      this.ordersToUpdate[existingProductIndex] = order;
    } else {
      this.ordersToUpdate.push(order);
    }

    this.isDraftSaved = false;
  }
  addNewOrder(date: any) {
    if (this.orderDeadlineLoading || this.isOrderDateExpired(date)) return;
    if (
      this.isChangeStatus2() === true &&
      this.selectedType.id != this.reportMonthlyTypeId
    ) {
      alert('يجب تسجيل حالة الاستلام للطلبية السابقة'); // "Receipt status must be recorded for previous students"
      return;
    }
    // Check if there is any date in openDates greater than the provided date
    // const hasLaterDate = this.datesToAdd?.some(
    //   (d: any) => d.createdAt.toDate() < date.toDate()
    // );
    const hasLaterDate = this.datesToAdd?.some(
      (d: any) => d.createdAt.toDate() < date.toDate(),
    );
    if (hasLaterDate) {
      alert('يرجى الاضافة اولا لقبل هذا التاريخ'); // "Cannot add a new order before completing previous orders"
      return;
    }

    this.selectedDate = date;
    this.combinedData = this.data.map((product: any) => {
      const s = {
        id: -1,
        name: product.name,
        productId: product.id,
        qnt: '',
        qntF: '',
        unit: product.unit,
        unitF: product.unitF,
      };
      return s;
    });

    this.isToAddMode = true;
    this.isPreSent = false;
    this.ordersToAdd = [];
    this.ordersToUpdate = [];
    this.restoreOrderDraft();
  }

  /** Identifies one local draft without mixing branches, order types or dates. */
  private getOrderDraftIdentity(): OrderDraftIdentity | null {
    if (
      !this.branch?.id ||
      !this.selectedType?.id ||
      this.selectedType.id === '5' ||
      !this.selectedDate
    ) {
      return null;
    }

    return {
      branchId: String(this.branch.id),
      typeId: String(this.selectedType.id),
      orderDateKey: this.orderDraftStorage.buildDateKey(this.selectedDate),
    };
  }

  /** Saves only when the user explicitly chooses to keep a local draft. */
  saveOrderDraft(): void {
    const identity = this.getOrderDraftIdentity();
    if (!identity) return;

    const changedRows = [...this.ordersToAdd, ...this.ordersToUpdate];
    if (changedRows.length === 0) return;

    const draft = this.orderDraftStorage.save(
      identity,
      changedRows,
      this.draftFieldsByRow(changedRows),
    );
    this.draftSavedAt = draft ? new Date(draft.savedAt) : null;
    this.isDraftSaved = !!draft;
    this.setLockedDraftFields(draft?.rows ?? []);
    this.unsavedDraftFields.clear();
  }

  /** Restores the editable values and rebuilds the pending-send collection. */
  private restoreOrderDraft(): void {
    const identity = this.getOrderDraftIdentity();
    if (!identity) {
      this.draftSavedAt = null;
      this.isDraftSaved = false;
      this.lockedDraftFields.clear();
      this.unsavedDraftFields.clear();
      return;
    }

    const draft = this.orderDraftStorage.restore(identity, this.combinedData);
    if (!draft) {
      this.draftSavedAt = null;
      this.isDraftSaved = false;
      this.lockedDraftFields.clear();
      this.unsavedDraftFields.clear();
      return;
    }

    const changedIds = new Set(draft.rows.map((row) => row.rowId));
    const restoredRows = this.combinedData.filter((row) =>
      changedIds.has(String(row.productId ?? row.id ?? '')),
    );

    this.ordersToAdd = restoredRows.filter((row) => row.id === -1);
    this.ordersToUpdate = restoredRows.filter((row) => row.id !== -1);
    this.draftSavedAt = new Date(draft.savedAt);
    this.isDraftSaved = true;
    this.setLockedDraftFields(draft.rows);
    this.unsavedDraftFields.clear();
  }

  /** Removes a draft only after its Firestore write has completed successfully. */
  private clearOrderDraft(): void {
    const identity = this.getOrderDraftIdentity();
    if (!identity) return;

    this.orderDraftStorage.remove(identity);
    this.draftSavedAt = null;
    this.isDraftSaved = false;
    this.lockedDraftFields.clear();
    this.unsavedDraftFields.clear();
  }

  /** A successful server write completes and removes the corresponding local draft. */
  private updateOrderDraftAfterSuccessfulWrite(): void {
    this.clearOrderDraft();
  }

  /** Locks populated values captured in the last explicit draft save. */
  private setLockedDraftFields(rows: OrderDraftRow[]): void {
    this.lockedDraftFields.clear();
    const fields: OrderDraftField[] = [
      'qnt',
      'qntF',
      'status',
      'qntNotRequirement',
      'isCashEnabled',
      'cashValue',
      'note',
    ];

    for (const row of rows) {
      if (Array.isArray(row.lockedFields)) {
        for (const field of row.lockedFields) {
          // Older drafts may list a field that the user left empty. Empty fields
          // must remain editable so the order can be completed and submitted.
          if (this.hasDraftValue(row[field])) {
            this.lockedDraftFields.add(this.draftFieldKey(row.rowId, field));
          }
        }
      } else {
        // Compatibility with drafts saved before field-level locking was introduced.
        for (const field of fields) {
          if (this.hasDraftValue(row[field])) {
            this.lockedDraftFields.add(this.draftFieldKey(row.rowId, field));
          }
        }
      }
    }
  }

  private markDraftFieldChanged(row: any, field: OrderDraftField): void {
    if (this.selectedType?.id === '5') return;
    const rowId = String(row.productId ?? row.id ?? '');
    if (!rowId) return;
    this.unsavedDraftFields.add(this.draftFieldKey(rowId, field));
    this.isDraftSaved = false;
  }

  private draftFieldsByRow(
    rows: any[],
  ): ReadonlyMap<string, readonly OrderDraftField[]> {
    const result = new Map<string, OrderDraftField[]>();
    const fields: OrderDraftField[] = [
      'qnt',
      'qntF',
      'status',
      'qntNotRequirement',
      'isCashEnabled',
      'cashValue',
      'note',
    ];

    for (const row of rows) {
      const rowId = String(row.productId ?? row.id ?? '');
      result.set(
        rowId,
        fields.filter((field) => {
          const key = this.draftFieldKey(rowId, field);
          return (
            this.hasDraftValue(row[field]) &&
            (this.lockedDraftFields.has(key) ||
              this.unsavedDraftFields.has(key))
          );
        }),
      );
    }
    return result;
  }

  private draftFieldKey(rowId: string, field: string): string {
    return `${rowId}:${field}`;
  }

  /** Zero is a valid order value; blank, null and unchecked defaults are not locked. */
  private hasDraftValue(value: unknown): boolean {
    return (
      value !== null && value !== undefined && value !== '' && value !== false
    );
  }
  /// Other
  async logout(): Promise<void> {
    try {
      await this.authService.logout();
    } catch {
      alert('تعذر تسجيل الخروج. حاول مرة أخرى.');
    }
  }

  /////////Start Daily reports

  openingStock: any = [];
  async getOpeningStock(): Promise<void> {
    const q = query(
      collection(this.apiService.db, collectionNames.openingStock),
      where('branchId', '==', this.branch.id),
      where('typeId', '==', this.selectedType.id),
      orderBy('createdAt', 'asc'),
    );

    const snapshot = await getDocs(q);

    this.openingStock = snapshot.docs.map((doc) => ({
      id: doc.id,
      productId: doc.data()['productId'],
      branchId: doc.data()['branchId'],
      openingStockQnt: doc.data()['openingStockQnt'],
    }));
  }

  dailyReports: any = [];
  async getDailyReports(startOfDate: Date, endOfDate: Date): Promise<void> {
    // Get the first and last day of the current month
    this.dailyReportUpdates = await this.dailyReportService.getLastupdate(
      this.branch.id,
      Timestamp.fromDate(this.normalizeDate(this.dateToAddInDaily!!)),
      this.apiService,
    );
    this.dailyReports = await this.dailyReportService.getData(
      this.selectedType.id,
      this.branch.id,
      startOfDate,
      endOfDate,
      this.dailyReportUpdates,
      this.apiService,
    );
    // const q = query(
    //   collection(this.apiService.db, collectionNames.dailyReports),
    //   where("branchId", "==", this.branch.id),
    //   where("typeId", "==", this.selectedType.id),
    //   where("date", ">=", Timestamp.fromDate(startOfDate)),
    //   where("date", "<=", Timestamp.fromDate(endOfDate)),
    // );

    // const snapshot = await getDocs(q);
    // this.dailyReports = snapshot.docs.map(doc => ({
    //   id: doc.id,
    //   productId: doc.data()['productId'],
    //   branchId: doc.data()['branchId'],
    //   openingStockId: doc.data()['openingStockId'],
    //   openingStockQnt: doc.data()['openingStockQnt'],
    //   recieved: doc.data()['recieved'],
    //   add: doc.data()['add'],
    //   sales: doc.data()['sales'],
    //   staffMeal: doc.data()['staffMeal'],
    //   transfer: doc.data()['transfer'],
    //   dameged: doc.data()['dameged'],
    //   closeStock: doc.data()['closeStock'],
    // }));
  }

  normalizeDate(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  dailyReportsDates: any = [];
  dailyReportsDates1: any = [];
  filteredLocalReports: any;
  async getDailyReportsDates(): Promise<void> {
    this.blockedTransferDate = '';
    this.blockedTransferUntil = 0;

    // Get the first and last day of the current month
    const now = new Date();
    // const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
    // const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59); // last day of month

    this.dailyReportsDates = await this.dailyReportService.getReportDates(
      this.branch.id,
      this.selectedType.id,
      this.apiService,
    );
    this.dailyReportsDates1 = this.dailyReportsDates;

    // const tempRef = doc(this.apiService.db, 'temp', 'serverTime');
    // const serverTimestamp = Timestamp.now();
    // await setDoc(tempRef, { serverTime: serverTimestamp });
    // const tempSnap = await getDoc(tempRef);
    // const serverDate = tempSnap.data()?.['serverTime']?.toDate?.();

    // console.log("this.dailyReportsDates1", this.dailyReportsDates1);

    // console.log(this.dailyReportsDates);

    const serverDatesKeys = this.dailyReportsDates.map((item: any) =>
      this.dailyReportService.getDateKey(item.date.toDate()),
    );

    this.filteredLocalReports = this.dailyReportService
      .getLocalData()
      .filter(
        (localReport: any) =>
          localReport.branchId !== this.branch.id ||
          localReport.typeId !== this.selectedType.id ||
          serverDatesKeys.includes(localReport.date),
      );

    this.dailyReportService.saveToLocal(this.filteredLocalReports);

    // ثم خزّن هذه البيانات المفلترة كبياناتك المحلية الجديدة
    // this.dailyReportService.saveLocalData(filteredLocalReports);

    // // Set the start and end of today (midnight to 23:59:59)
    // const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    // const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);

    // // Convert to Firestore Timestamps
    // const startTimestamp = Timestamp.fromDate(startOfDay);
    // const endTimestamp = Timestamp.fromDate(endOfDay);

    // // Check if a report for today already exists
    // const reportExists = this.dailyReportsDates.some((item: any) => {
    //   const createdAt = item.date.toDate();  // Ensure createdAt is converted to Date if it's a Firebase Timestamp
    //   return createdAt >= startTimestamp.toDate() && createdAt <= endTimestamp.toDate();
    // });

    if (this.dailyReportsDates.length > 0) {
      const normalizedDates = this.dailyReportsDates.map((item: any) =>
        this.normalizeDate(item.date.toDate()),
      );
      // Get the oldest date from the list
      const oldestDate = new Date(
        Math.min(...normalizedDates.map((d: Date) => d.getTime())),
      );

      // Normalize current date
      const currentDate = this.normalizeDate(new Date());

      // Set starting point for search
      let tempDate = new Date(oldestDate);
      let oldestMissingDate: Date | null = null;

      // Check each date from oldest to today
      while (tempDate < currentDate) {
        const exists = normalizedDates.some(
          (d: Date) => d.getTime() === tempDate.getTime(),
        );

        if (!exists) {
          oldestMissingDate = new Date(tempDate); // Found the missing date
          break;
        }

        // Move to next day
        tempDate.setDate(tempDate.getDate() + 1);
      }

      // Step 2: Check if today is missing
      const todayExists = normalizedDates.some(
        (d: Date) => d.getTime() === currentDate.getTime(),
      );

      // Step 3: Final result
      if (oldestMissingDate) {
        this.dateToAddInDaily = oldestMissingDate;
      } else if (!todayExists) {
        this.dateToAddInDaily = currentDate;
      } else {
        this.dateToAddInDaily = undefined;
      }
    } else {
      // console.log("mmmm",now.getMonth());
      // console.log("mmmm",now);

      this.dateToAddInDaily = new Date(now.getFullYear(), now.getMonth(), 1); // Set the current time if no report exists

      // const itemToDelete = this.getItemsInPreviousMonthFromServer(this.dailyReportsDates1, serverDate)
      // console.log("filterd: : ", itemToDelete);
    }

    if (this.dateToAddInDaily) {
      const nextDay = transferDate(this.dateToAddInDaily);
      const priorDay = new Date(Date.parse(`${nextDay}T00:00:00Z`) - 86400000)
        .toISOString()
        .slice(0, 10);
      const prior = await this.inventoryTransfers.day(this.branch.id, priorDay);
      const pendingUntil = Object.keys(prior['pendingProducts'] || {}).reduce(
        (latest, productId) =>
          Math.max(
            latest,
            prior['pendingDeadlines']?.[productId]?.toMillis?.() ??
              transferExpiry(priorDay).toMillis(),
          ),
        0,
      );
      if (pendingUntil > Date.now()) {
        this.blockedTransferDate = priorDay;
        this.blockedTransferUntil = pendingUntil;
        this.dateToAddInDaily = undefined;
      }
    }

    // this.selectedDateToAddObject = this.dailyReportsDates1.find((report: any) => {
    //   const reportDate = report.date.toDate(); // تحويل من Firestore Timestamp إلى JavaScript Date
    //   reportDate.setHours(0, 0, 0, 0); // تجاهل الوقت
    //   return reportDate.getTime() === this.dateToAddInDaily!.getTime();
    // });

    // console.log("selectedDateToAddObject",this.selectedDateToAddObject);

    // // Handle missing dates logic
    // const sortedReports = this.dailyReportsDates
    //   .map((item: any) => this.normalizeDate(item.date.toDate())) // Normalize to midnight
    //   .sort((a: Date, b: Date) => a.getTime() - b.getTime());

    // let missingDate: Date | null = null;

    // if (sortedReports.length > 0) {
    //   const oldestReportDate = sortedReports[0];
    //   const currentDate = this.normalizeDate(now);

    //   const tempDate = new Date(oldestReportDate);

    //   while (tempDate < currentDate) {
    //     tempDate.setDate(tempDate.getDate() + 1);

    //     const normalizedTemp = this.normalizeDate(tempDate);

    //     const exists = sortedReports.some(
    //       (reportDate: Date) => reportDate.getTime() === normalizedTemp.getTime()
    //     );

    //     if (!exists) {
    //       missingDate = normalizedTemp;
    //       break;
    //     }
    //   }

    //   const todayExists = sortedReports.some(
    //     (reportDate: Date) => reportDate.getTime() === currentDate.getTime()
    //   );

    //   if (!missingDate && !todayExists) {
    //     missingDate = null; // Only today is missing — ignore
    //     console.log('Only today is missing. Ignoring.');
    //   } else if (!missingDate) {
    //     console.log('No missing dates.');
    //   } else {
    //     console.log('The oldest missing date is:', missingDate);
    //   }
    // }

    this.dailyReportsDates = this.dailyReportsDates.map((data: any) =>
      data.date.toDate(),
    );

    const tempRef = doc(this.apiService.db, 'temp', 'serverTime');
    const serverTimestamp = Timestamp.now();
    await setDoc(tempRef, withActivityId({ serverTime: serverTimestamp }));
    const tempSnap = await getDoc(tempRef);
    const serverDate = tempSnap.data()?.['serverTime']?.toDate?.();
    const itemToDelete = this.getItemsInPreviousMonthFromServer(
      this.dailyReportsDates1,
      serverDate,
    );

    // const a = activityStorage.getItem("dailyReport")

    const startOfPrevMonth = new Date(
      serverDate.getFullYear(),
      serverDate.getMonth() - 1,
      1,
    );
    const endOfPrevMonth = new Date(
      serverDate.getFullYear(),
      serverDate.getMonth(),
      0,
      23,
      59,
      59,
    );

    const filtered = this.filteredLocalReports.filter((item: any) => {
      const itemDate = new Date(item.date); // لأن date عبارة عن string
      return !(itemDate >= startOfPrevMonth && itemDate <= endOfPrevMonth);
    });

    // await this.getDailyReports();
  }

  async initDaily() {
    await this.getDailyReportsDates();
    await this.getOpeningStock();
    await this.deleteOldDailyReportsDatesIfSixthOfMonth();
    this.combineDataWithReports();
    if (this.dateToAddInDaily) {
      this.transferDayDate = transferDate(this.dateToAddInDaily);
      this.transferDayState = await this.inventoryTransfers.day(
        this.branch.id,
        this.transferDayDate,
      );
      // Accepted incoming transfers are posted to a receiver's new report at save time.
      for (const item of this.combinedData) {
        const net = Number(
          this.transferDayState['acceptedNet']?.[item.productId] || 0,
        );
        if (net && !this.isReadDailyMode) {
          this.applyAcceptedTransferToRow(item, net, this.transferDayState['addProducts']?.[item.productId]);
        }
        if (!this.isReadDailyMode) {
          item.pendingTransferQty = Number(
            this.transferDayState['reservedQuantities']?.[item.productId] || 0,
          );
        }
      }
    } else {
      this.transferDayState = {};
      this.transferDayDate = '';
    }
    this.groupDatesByMonth();
  }

  dateToAddInDaily: Date | undefined;

  ifThereisEmptyValue(): boolean {
    return this.combinedData.some((item) => {
      // إذا كان المنتج مبيعات، نعتبره "غير فارغ" دائماً (نرجح false للـ some)
      if (item.isSales === true) {
        return false;
      }

      // للمنتجات الأخرى، نتحقق من الفراغ
      const isEmpty =
        item.openingStockQnt === null ||
        item.openingStockQnt === undefined ||
        item.openingStockQnt === '';

      if (isEmpty) {
        console.warn(`المنتج "${item.name}" يفتقد لقيمة مخزون أول المدة.`);
      }

      return isEmpty;
    });
  }
  // ifThereisEmptyValue(): boolean {
  //   // 1. فلترة العناصر الفارغة وتخزينها في متغير
  //   const emptyItems = this.combinedData.filter(item =>
  //     item.openingStockQnt === null ||
  //     item.openingStockQnt === undefined ||
  //     item.openingStockQnt === ''
  //   );

  //   // 2. إذا وجدنا عناصر فارغة، نقوم بطباعتها فوراً
  //   if (emptyItems.length > 0) {
  //     console.warn("⚠️ تم العثور على حقول فارغة في المنتجات التالية:");
  //     console.table(emptyItems.map(item => ({
  //       المنتج: item.name || item.productId,
  //       الحالة: 'مخزون أول المدة فارغ'
  //     })));
  //   }

  //   // 3. إرجاع true إذا كانت القائمة تحتوي على أي عنصر فارغ (لتعطيل الزر)
  //   return emptyItems.length > 0;
  // }

  combineDataWithReports() {
    // 1. توليد البيانات الأساسية فقط (بدون حساب closeStock)
    this.combinedData = this.data.map((product: any) => {
      const report = this.dailyReports.find(
        (o: any) => o.productId === product.id && o.branchId === this.branch.id,
      );
      const openingStock = this.openingStock.find(
        (o: any) => o.productId === product.id && o.branchId === this.branch.id,
      );

      var s: any = {
        dailyReportId: report?.id,
        productId: product.id,
        productName: product.name,
        productUnit: product.unit,
        isSales: product.isSales,
        deductions: product.deductions,
        parentProduct: product.parentProduct,
        openingStockId: this.isReadDailyMode
          ? (report?.openingStockId ?? 1)
          : (openingStock?.id ?? -1),
        openingStockQnt: this.isReadDailyMode
          ? (report?.openingStockQnt ?? '')
          : (openingStock?.openingStockQnt ?? ''),
        recieved: report?.recieved ?? '',
        add: report?.add ?? '',
        dailyExcessQuantity: report?.dailyExcessQuantity ?? 0,
        staffMeal: report?.staffMeal ?? '',
        transfer: report?.transfer ?? '',
        pendingTransferQty: report?.pendingTransferQty ?? 0,
        directTransfer: report?.directTransfer ?? '',
        canceled: report?.canceled ?? '',
        freeIncrease: report?.freeIncrease ?? '',
        dameged: report?.dameged ?? '',
        sales: report?.sales ?? '',
      };
      if (report && report.note) {
        s.note = report.note;
      }

      return s;
    });

    // 2. دمج المنتجات الفرعية مع الرئيسية

    let productsHaveSubProducts: any[] = [];
    let idsToDelete: any[] = [];

    this.combinedData.forEach((item: any, index1: number) => {
      if (item.parentProduct) {
        const parentProduct1 = this.combinedData.find(
          (element: any) => element.productId == item.parentProduct,
        );

        if (parentProduct1) {
          const index = productsHaveSubProducts.findIndex(
            (d: any) => d.productId == item.parentProduct,
          );

          // استبعاد بعض الحقول من المنتج الفرعي
          const {
            openingStockId,
            openingStockQnt,
            recieved,
            transfer,
            closeStock,
            productName1,
            productUnit,
            ...filteredItem
          } = item;

          // استبعاد الحقول من المنتج الرئيسي
          const {
            add,
            dameged,
            parentProduct,
            sales,
            staffMeal,
            freeIncrease,
            ...filteredParent
          } = parentProduct1;

          if (index != -1) {
            productsHaveSubProducts[index].products.push(filteredItem);
          } else {
            filteredParent.products = [filteredItem];
            productsHaveSubProducts.push(filteredParent);
          }

          idsToDelete.push(item.productId);
        }
      }
    });

    // إزالة العناصر الفرعية من القائمة الأصلية
    this.combinedData = this.combinedData
      .filter((item: any) => !idsToDelete.includes(item.productId))
      .concat(productsHaveSubProducts); // إضافة المجموعات الجديدة

    const groupedByProductId = new Map();

    this.combinedData.forEach((item) => {
      const existing = groupedByProductId.get(item.productId);

      // إذا كان المنتج الحالي يحتوي على منتجات فرعية أو لم تتم إضافته بعد
      if (
        !existing ||
        (item.products?.length &&
          (!existing.products || existing.products.length === 0))
      ) {
        groupedByProductId.set(item.productId, item);
      }
    });

    // إعادة تعيين combinedData فقط إلى المنتجات المرغوبة
    this.combinedData = Array.from(groupedByProductId.values());

    // 4. الآن نحسب closeStock بعد الدمج
    this.combinedData = this.combinedData.map((item: any) => {
      const closeStock = this.calculateClosingStock(
        item,
        undefined,
        item.productUnit,
      );
      return {
        ...item,
        closeStock,
      };
    });
  }

  // combineDataWithReports() {

  //   this.combinedData = this.data.map((product: any) => {
  //     const report = this.dailyReports.find((o: any) => o.productId === product.id && o.branchId == this.branch.id);
  //     const openingStock = this.openingStock.find((o: any) => o.productId === product.id && o.branchId == this.branch.id);

  //     console.log(report);

  //     console.log(product);

  //     // const qnt = report?.qnt ?? '';
  //     // const status = qnt == '0' ? '4' : (report?.status ?? '0');

  //     var s: any = {
  //       dailyReportId: report ? report.id : undefined,
  //       productId: product.id,
  //       productName: product.name,
  //       productUnit: product.unit,
  //       parentProduct: product.parentProduct,
  //     };

  // if (report && report.note) {
  //   s.note = report.note
  // }

  // return s
  //   });

  // let productsHaveSubProducts: any[] = [];
  // let idsToDelete: any[] = [];

  // this.combinedData.forEach((item: any, index1: number) => {
  //   if (item.parentProduct) {
  //     const parentProduct1 = this.combinedData.find((element: any) => element.productId == item.parentProduct);

  //     if (parentProduct1) {
  //       const index = productsHaveSubProducts.findIndex((d: any) => d.productId == item.parentProduct);

  //       // استبعاد بعض الحقول من المنتج الفرعي
  //       const {
  //         openingStockId, openingStockQnt, recieved, transfer, closeStock, productName1, productUnit,
  //         ...filteredItem
  //       } = item;

  //       // استبعاد الحقول من المنتج الرئيسي
  //       const {
  //         add, dameged, parentProduct, sales, staffMeal, ...filteredParent
  //       } = parentProduct1;

  //       if (index != -1) {
  //         productsHaveSubProducts[index].products.push(filteredItem);
  //       } else {
  //         filteredParent.products = [filteredItem];
  //         productsHaveSubProducts.push(filteredParent);
  //       }

  //       idsToDelete.push(item.productId);
  //     }
  //   }
  // });

  // // إزالة العناصر الفرعية من القائمة الأصلية
  // this.combinedData = this.combinedData
  //   .filter((item: any) => !idsToDelete.includes(item.productId))
  //   .concat(productsHaveSubProducts); // إضافة المجموعات الجديدة

  // const groupedByProductId = new Map();

  // this.combinedData.forEach(item => {
  //   const existing = groupedByProductId.get(item.productId);

  //   // إذا كان المنتج الحالي يحتوي على منتجات فرعية أو لم تتم إضافته بعد
  //   if (!existing || (item.products?.length && (!existing.products || existing.products.length === 0))) {
  //     groupedByProductId.set(item.productId, item);
  //   }
  // });

  // // إعادة تعيين combinedData فقط إلى المنتجات المرغوبة
  // this.combinedData = Array.from(groupedByProductId.values());

  //    this.combinedData = this.data.map((product: any) => {
  //     const report = this.dailyReports.find((o: any) => o.productId === product.id && o.branchId == this.branch.id);
  //     const openingStock = this.openingStock.find((o: any) => o.productId === product.id && o.branchId == this.branch.id);

  //     console.log(report);

  //     console.log(product);

  //     // const qnt = report?.qnt ?? '';
  //     // const status = qnt == '0' ? '4' : (report?.status ?? '0');
  //     const closing1 = this.calculateClosingStock(report, openingStock, product.productUnit);
  //     var s: any = {
  //       dailyReportId: report ? report.id : undefined,
  //       productId: product.id,
  //       productName: product.name,
  //       productUnit: product.unit,
  //       parentProduct: product.parentProduct,
  //       openingStockId: this.isReadDailyMode
  //         ? (report?.openingStockId ?? 1)
  //         : (openingStock?.id ?? -1),
  //       openingStockQnt: this.isReadDailyMode ? (report?.openingStockQnt ?? '') : openingStock?.openingStockQnt ?? '',
  //       recieved: report?.recieved ?? '',
  //       add: report?.add ?? '',
  //       staffMeal: report?.staffMeal ?? '',
  //       transfer: report?.transfer ?? '',
  //       dameged: report?.dameged ?? '',
  //       sales: report?.sales ?? '',

  //       closeStock: this.isReadDailyMode ? (report?.closeStock ?? '') : closing1
  //       // dameged:  report.dameged,

  //     };

  //     if (report && report.note) {
  //       s.note = report.note
  //     }

  //     return s
  //   });

  //   console.log('combinedData', this.combinedData);
  //   console.log('productsHaveSubProducts', productsHaveSubProducts);
  // }

  // calculateClosingStock(
  //   reportOrData: any,
  //   openingStock?: any,
  //   unit: number = 1 // default to 1 if not passed
  // ): number | string {
  //   let openingStockQnt: number;
  //   let recieved: number;
  //   let add: number;
  //   let sales: number;
  //   let staffMeal: number;
  //   let transfer: number;
  //   let directTransfer: number;

  //   let dameged: number;

  //   if (openingStock) {
  //     // Two-argument version
  //     openingStockQnt = Number(openingStock?.openingStockQnt ?? 0);
  //     recieved = Number(reportOrData?.recieved ?? 0);
  //     add = reportOrData?.products
  //       ? reportOrData.products.reduce((total: number, p: any) => total + Number(p.add || 0), 0)
  //       : Number(reportOrData?.add ?? 0);
  //     sales = reportOrData?.products
  //       ? reportOrData.products.reduce((total: number, p: any) => total + Number(p.sales || 0), 0)
  //       : Number(reportOrData?.sales ?? 0);
  //     staffMeal = reportOrData?.products
  //       ? reportOrData.products.reduce((total: number, p: any) => total + Number(p.staffMeal || 0), 0)
  //       : Number(reportOrData?.staffMeal ?? 0);
  //     transfer = Number(reportOrData?.transfer ?? 0);
  //     directTransfer = Number(reportOrData?.directTransfer ?? 0);
  //     dameged = reportOrData?.products
  //       ? reportOrData.products.reduce((total: number, p: any) => total + Number(p.dameged || 0), 0)
  //       : Number(reportOrData?.dameged ?? 0);
  //   } else {
  //     // One-object version
  //     openingStockQnt = Number(reportOrData?.openingStockQnt ?? 0);
  //     recieved = Number(reportOrData?.recieved ?? 0);
  //     add = reportOrData?.products
  //       ? reportOrData.products.reduce((total: number, p: any) => total + Number(p.add || 0), 0)
  //       : Number(reportOrData?.add ?? 0);
  //     sales = reportOrData?.products
  //       ? reportOrData.products.reduce((total: number, p: any) => total + Number(p.sales || 0), 0)
  //       : Number(reportOrData?.sales ?? 0);
  //     staffMeal = reportOrData?.products
  //       ? reportOrData.products.reduce((total: number, p: any) => total + Number(p.staffMeal || 0), 0)
  //       : Number(reportOrData?.staffMeal ?? 0);
  //     transfer = Number(reportOrData?.transfer ?? 0);
  //     directTransfer = Number(reportOrData?.directTransfer ?? 0);
  //     dameged = reportOrData?.products
  //       ? reportOrData.products.reduce((total: number, p: any) => total + Number(p.dameged || 0), 0)
  //       : Number(reportOrData?.dameged ?? 0);
  //   }

  //   const total =
  //     openingStockQnt +
  //     (recieved * unit) +
  //     add -
  //     sales -
  //     staffMeal -
  //     transfer -
  //     directTransfer -
  //     dameged;

  //   return isNaN(total) ? '-' : total
  // }

  calculateClosingStock(
    reportOrData: any,
    openingStock?: any,
    unit: number = 1,
  ): number | string {
    return this.dailyReportCalculator.calculateClosingStock(
      reportOrData,
      openingStock,
      unit,
    );

    /* Legacy implementation retained temporarily for comparison during migration.

    // 1. تحديد مصدر مخزون أول المدة
    const source = openingStock ? openingStock : reportOrData;
    const openingStockQnt = Number(source?.openingStockQnt ?? 0);

    // 2. استخراج القيم الأساسية
    const recieved = Number(reportOrData?.recieved ?? 0);
    const transfer = Number(reportOrData?.transfer ?? 0);
    const directTransfer = Number(reportOrData?.directTransfer ?? 0);


    // 3. حساب القيم التراكمية
    let add = 0, sales = 0, staffMeal = 0, dameged = 0, freeIncrease = 0, canceled = 0;

    if (reportOrData?.products && Array.isArray(reportOrData.products)) {
      reportOrData.products.forEach((p: any) => {
        add += Number(p.add ?? 0);
        sales += Number(p.sales ?? 0);
        staffMeal += Number(p.staffMeal ?? 0);
        dameged += Number(p.dameged ?? 0);
        freeIncrease += Number(p.freeIncrease ?? 0);
        canceled += Number(p.canceled ?? 0);
      });
    } else {
      add = Number(reportOrData?.add ?? 0);
      sales = Number(reportOrData?.sales ?? 0);
      staffMeal = Number(reportOrData?.staffMeal ?? 0);
      freeIncrease = Number(reportOrData?.freeIncrease ?? 0);
      canceled = Number(reportOrData?.canceled ?? 0);
      dameged = Number(reportOrData?.dameged ?? 0);
    }

    // 4. المعادلة النهائية
    const total =
      openingStockQnt +
      (recieved * unit) +
      add +
      canceled -
      sales -
      staffMeal -
      transfer -
      directTransfer -
      freeIncrease -
      dameged;

    // --- طباعة القيم في الـ Console ---
    console.table({
      "Opening Stock": openingStockQnt,
      "Recieved (Raw)": recieved,
      "Unit": unit,
      "Recieved * Unit": recieved * unit,
      "Additions (+)": add,
      "Canceled (+)": canceled,
      "Sales (-)": sales,
      "Staff Meal (-)": staffMeal,
      "Transfer (-)": transfer,
      "Direct Transfer (-)": directTransfer,
      "Damaged (-)": dameged,
      "Final Total": total
    });

    return isNaN(total) ? '-' : total; */
  }

  isModalOpen = false;

  openModal(
    field: string,
    item: any,
    i: number,
    subProduct: any = null,
    isRecieved = false,
  ) {
    const productUnit = item.productUnit ?? 1;
    if (this.isModalOpen == false) {
      const modalRef = isRecieved
        ? this.modalService.open(ReasonDialogComponent2)
        : this.modalService.open(ReasonDialogComponent);

      modalRef.result
        .then((result) => {
          if (result === null || result.length == 0) {
            if (field == 'transfer') {
              this.combinedData[i][field] = '';
              this.combinedData[i].note = undefined;
            } else {
              if (subProduct) {
                this.combinedData[i].products[subProduct.i].note = undefined;
                this.combinedData[i].products[subProduct.i][field] = '';
              } else {
                this.combinedData[i][field] = '';
                this.combinedData[i].note = undefined;
              }
            }

            // this.combinedData[i][field] = ""
            // تم الإلغاء من قبل المستخدم
            // console.log("cenceled", this.combinedData[this.handleDilogReson.i]);
            const updatedCloseStock = this.calculateClosingStock(
              this.combinedData[i],
              undefined,
              productUnit,
            );
            this.combinedData[i].closeStock = updatedCloseStock;
            this.isModalOpen = false;

            return;
          }

          const fieldMap: any = {
            add: 'الجرد',
            dameged: 'التالف',
            transfer: 'التحويل',
            recieved: 'المستلم',
            freeIncrease: 'تعويض زبون',
            canceled: 'مكنسل',
          };
          const fieldNameAr = fieldMap[field] || field;
          const formattedReason = `(${fieldNameAr}: ${result})`;

          if (field == 'transfer') {
            const old = this.combinedData[i].note;
            this.combinedData[i].note = old
              ? old + ' | ' + formattedReason
              : formattedReason;
          } else {
            if (subProduct) {
              const old = this.combinedData[i].products[subProduct.i].note;
              this.combinedData[i].products[subProduct.i].note = old
                ? old + ' | ' + formattedReason
                : formattedReason;
            } else {
              const old = this.combinedData[i].note;
              this.combinedData[i].note = old
                ? old + ' | ' + formattedReason
                : formattedReason;
            }
          }

          // const updatedCloseStock = this.calculateClosingStock(this.combinedData[i], undefined, productUnit);
          // this.combinedData[i].closeStock = updatedCloseStock;
          this.isModalOpen = false;
        })
        .catch(() => {
          if (field == 'transfer') {
            this.combinedData[i][field] = '';
            this.combinedData[i].note = undefined;
          } else {
            if (subProduct) {
              this.combinedData[i].products[subProduct.i].note = undefined;
              this.combinedData[i].products[subProduct.i][field] = '';
            } else {
              this.combinedData[i][field] = '';
              this.combinedData[i].note = undefined;
            }
          }

          const updatedCloseStock = this.calculateClosingStock(
            this.combinedData[i],
            undefined,
            productUnit,
          );
          this.combinedData[i].closeStock = updatedCloseStock;
          this.isModalOpen = false;
        });
      this.isModalOpen = true;
    }
  }

  // processDirectTransfer() {
  //   // 1. تصفير القيم لجميع المنتجات قبل الحساب
  //   this.combinedData.forEach(p => p.directTransfer = "");

  //   this.combinedData.forEach((item) => {
  //     // 2. تحديد الأهداف (الفرعية أو العنصر نفسه)
  //     const hasSubProducts = item.products?.length > 0;
  //     const targets = hasSubProducts ? item.products : [item];

  //     targets.forEach((target: any) => {
  //       const targetId = target.deductFromProduct;

  //       if (targetId) {
  //         const productIndex = this.combinedData.findIndex(p => p.productId === targetId);

  //         if (productIndex !== -1) {
  //           // --- التعديل الجوهري هنا ---
  //           const amount = target.deductAmount || 0;

  //           // نبحث عن المبيعات في الفرعي أولاً، إذا لم توجد نأخذ مبيعات الأب
  //           const salesValue = target.sales ?? item.sales ?? 0;

  //           const currentVal = this.combinedData[productIndex].directTransfer === "" ? 0 : this.combinedData[productIndex].directTransfer;

  //           // الحساب: القيمة السابقة + (كمية الخصم * المبيعات)
  //           this.combinedData[productIndex].directTransfer = currentVal + (amount * salesValue);

  //           // تحديث المخزون
  //           const productUnit = this.combinedData[productIndex].productUnit ?? 1;
  //           this.combinedData[productIndex].closeStock = this.calculateClosingStock(
  //             this.combinedData[productIndex],
  //             undefined,
  //             productUnit
  //           );
  //         }
  //       }
  //     });
  //   });
  // }

  processDirectTransfer(): boolean {
    let hasNegative = false;
    const previousTransfers = new Map(
      this.combinedData.map((item: any) => [
        item.productId,
        Number(item.directTransfer || 0),
      ]),
    );
    // 1. تصفير القيم لجميع المنتجات قبل الحساب
    this.combinedData.forEach((p) => (p.directTransfer = ''));

    this.combinedData.forEach((item) => {
      // 2. تحديد الأهداف (الفرعية أو العنصر نفسه)
      const hasSubProducts = item.products?.length > 0;
      const targets = hasSubProducts ? item.products : [item];

      targets.forEach((target: any) => {
        // التحقق من وجود مصفوفة الخصومات
        if (target.deductions && Array.isArray(target.deductions)) {
          // --- التعديل الجوهري هنا: التعامل مع المصفوفة ---
          target.deductions.forEach((deduction: any) => {
            // نفترض أن شكل العنصر داخل المصفوفة هو { productId: "...", amount: 10 }
            // أو حسب ما ذكرت [productId, amount] إذا كانت مصفوفة بسيطة
            const targetId = deduction.productId;
            const amount = deduction.amount || 0;

            if (targetId) {
              const productIndex = this.combinedData.findIndex(
                (p) => p.productId === targetId,
              );

              if (productIndex !== -1) {
                // نبحث عن المبيعات في الفرعي أولاً، إذا لم توجد نأخذ مبيعات الأب
                const salesValue = target.sales ?? item.sales ?? 0;

                const currentVal =
                  this.combinedData[productIndex].directTransfer === ''
                    ? 0
                    : this.combinedData[productIndex].directTransfer;

                // الحساب التراكمي: القيمة السابقة + (كمية الخصم من المصفوفة * المبيعات)
                this.combinedData[productIndex].directTransfer =
                  currentVal + amount * salesValue;

                // تحديث المخزون للمنتج المتأثر بالخصم
                const productUnit =
                  this.combinedData[productIndex].productUnit ?? 1;
                this.combinedData[productIndex].closeStock =
                  this.calculateClosingStock(
                    this.combinedData[productIndex],
                    undefined,
                    productUnit,
                  );

                if (this.combinedData[productIndex].closeStock < 0) {
                  hasNegative = true;
                }
              }
            }
          });
        }
      });
    });
    // Sales may deduct from a different product. Settle that product after
    // every direct-transfer total has been recalculated.
    for (const item of this.combinedData) {
      if (Number(item.directTransfer || 0) !== previousTransfers.get(item.productId)) {
        this.settleNegativeClosingStock(item, item.products);
      }
    }
    if (this.isReadDailyMode && !this.isDisabledDailyField()) {
      for (const item of this.combinedData) {
        if (
          Number(item.directTransfer || 0) ===
          previousTransfers.get(item.productId)
        )
          continue;
        const index = this.orderDailyToUpdate.findIndex(
          (row: any) => row.productId === item.productId,
        );
        if (index === -1) this.orderDailyToUpdate.push(item);
        else this.orderDailyToUpdate[index] = item;
      }
    }
    return hasNegative;
  }

  applyDefaultValuesAndRecalculate(currentBranchId: string) {
    if (!this.combinedData || this.combinedData.length === 0) return;

    this.combinedData.forEach((item, i) => {
      // 1. جلب إعدادات القيمة الافتراضية (مثال لعمود وجبة الموظف staffMeal)
      const config = this.getDefaultValueConfig(
        item.productId,
        'staffMeal',
        currentBranchId,
      );

      if (config) {
        if (config.enabled) {
          // تعبئة القيمة الافتراضية إذا كانت الخانة فارغة أو غير معرفة
          if (
            item.staffMeal === undefined ||
            item.staffMeal === null ||
            item.staffMeal === ''
          ) {
            item.staffMeal = config.qnt;
          }
        }
        // else {
        //   // إذا كان الحقل غير مفعل، يتم تفريغه
        //   item.staffMeal = '';
        // }
      }

      // 2. إذا كان الصنف يحتوي على منتجات فرعية (subProducts)
      if (item.products && item.products.length > 0) {
        item.products.forEach((subProduct: any) => {
          const subConfig = this.getDefaultValueConfig(
            subProduct.productId || item.productId,
            'staffMeal',
            currentBranchId,
          );
          if (subConfig) {
            if (subConfig.enabled) {
              if (
                subProduct.staffMeal === undefined ||
                subProduct.staffMeal === null ||
                subProduct.staffMeal === ''
              ) {
                subProduct.staffMeal = subConfig.qnt;
              }
            }
            // else {
            //   subProduct.staffMeal = '';
            // }
          }
        });
      }

      // 3. إعادة حساب المخزون المتبقي (closeStock) فوراً بعد تعبئة/تحديث القيم
      const updatedCloseStock = this.calculateClosingStock(
        item,
        undefined,
        item.productUnit,
      );
      item.closeStock = updatedCloseStock;
    });
  }

  /**
   * 1. جلب بيانات القيمة الافتراضية وحالة التفعيل لصنف وعمود معين
   */
  getDefaultValueConfig(
    itemId: string,
    columnName: string,
    currentBranchId: string,
  ): { qnt: number; enabled: boolean } | null {
    console.log('rule', this.defaultValueRules);
    if (!this.defaultValueRules || this.defaultValueRules.length === 0) {
      return null;
    }

    for (const rule of this.defaultValueRules) {
      // التحقق من الفرع ([] تعني تطبيق على الكل)
      const matchesBranch =
        rule.branchIds.length === 0 || rule.branchIds.includes(currentBranchId);

      if (matchesBranch) {
        const matchedItem = rule.items.find((item) => item.itemId === itemId);

        if (
          matchedItem &&
          matchedItem.columns &&
          matchedItem.columns[columnName]
        ) {
          return matchedItem.columns[columnName]!;
        }
      }
    }

    return null;
  }

  /**
   * 2. دالة تفحص ما إذا كان الحقل معطلاً من القيمة الافتراضية (enabled === false)
   */
  isFieldDisabledByDefault(
    itemId: string,
    columnName: string,
    currentBranchId: string,
  ): boolean {
    const config = this.getDefaultValueConfig(
      itemId,
      columnName,
      currentBranchId,
    );
    // إذا وجدت القاعدة وكان enabled يساوي false، نقوم بتعطيل الحقل
    return config !== null && config.enabled === false;
  }

  /**
   * 3. دالة لتطبيق القيم الافتراضية تلقائياً على عناصر الجدول عند تحميل البيانات
   */
  applyDefaultValues(currentBranchId: string) {
    if (!this.combinedData || this.combinedData.length === 0) return;

    this.combinedData.forEach((item, index) => {
      // مثال لعمود وجبة الموظف staffMeal
      const config = this.getDefaultValueConfig(
        item.itemId,
        'staffMeal',
        currentBranchId,
      );

      if (config) {
        // إذا كان الحقل مفعلاً وله قيمة افتراضية ولم يقم المستخدم بإدخال قيمة بعد
        if (
          config.enabled &&
          (item.staffMeal === undefined || item.staffMeal === '')
        ) {
          item.staffMeal = config.qnt;
        } else if (!config.enabled) {
          // إذا كان غير مفعل نضمن تفريغ القيمة
          item.staffMeal = '';
        }

        // إعادة حساب المخزون المغلق بعد تطبيق القيمة الافتراضية
        const updatedCloseStock = this.calculateClosingStock(
          item,
          undefined,
          item.productUnit,
        );
        item.closeStock = updatedCloseStock;
      }
    });
  }

  /**
   * دالة فرعية تفحص جميع قيود الحقول (القفل، التفعيل، الحد الأقصى، الحصة الأسبوعية)
   * @returns boolean - true إذا كان الإدخال صحيحاً، false إذا وُجد خرق للقيود
   */
  private validateFieldConstraints(
    field: string,
    item: any,
    productId: string,
    enteredValue: number,
    subProduct: any = null,
    productUnit: any = null,
  ): boolean {
    const currentBranchId = this.branch.id;
    const currentDate = this.selectedDate;

    // دالة مخصصة لإظهار التنبيه وتفريغ الخانة وإعادة حساب المخزون
    const handleForbiddenInput = (message: string) => {
      const modalRef = this.modalService.open(AlertDialogComponent, {
        text: message,
      });
      this.isModalOpen = true;

      const resetLogic = () => {
        if (subProduct) {
          item.products[subProduct.i][field] = '';
        } else {
          item[field] = '';
        }
        // إعادة حساب المخزون المغلق بعد تفريغ الحقل المرفوض
        item.closeStock = this.calculateClosingStock(
          item,
          undefined,
          productUnit,
        );
        this.isModalOpen = false;
      };

      modalRef.result.then(resetLogic).catch(resetLogic);
    };

    // 3. فحص الحد الأقصى (Max Value)
    const maxAllowed = this.getMaxValue(productId, field, currentBranchId);

    if (maxAllowed !== null && enteredValue > maxAllowed) {
      handleForbiddenInput(
        `عذراً، الكمية المدخلة (${enteredValue}) تتجاوز الحد الأقصى المسموح به وهو ${maxAllowed}.`,
      );
      return false;
    }

    // 4. فحص الحصة الأسبوعية (Weekly Quota) - خاص بحقل staffMeal
    if (field === 'staffMeal') {
      const quota = this.getWeeklyQuotaConfig(productId);
      if (quota && enteredValue > quota.remaining) {
        handleForbiddenInput(
          `عذراً! الكمية المدخلة (${enteredValue}) تتجاوز المتبقي من الحصة الأسبوعية (${quota.remaining}).\n` +
            `إجمالي الحصة: ${quota.amount} | المستخدم هذا الأسبوع: ${quota.used}`,
        );
        return false;
      }
    }

    return true; // جميع الشروط سليمة
  }

  onQuantityChange(
    field: string,
    item: any,
    i: number,
    subProduct: any = null,
    isUser: boolean = true,
  ): void {
    if (this.isModalOpen == true) {
      return;
    }
    const productId = this.combinedData[i].productId;
    const currentValue = Number(
      subProduct
        ? this.combinedData[i].products[subProduct.i][field]
        : this.combinedData[i][field],
    );

    // // 1. استدعاء دالة التحقق الفرعية
    const isValid = this.validateFieldConstraints(
      field,
      item,
      productId,
      currentValue,
      subProduct,
      item.productUnit,
    );

    // 2. إذا نجح التحقق، قم بإعادة حساب المخزون المتبقي بشكل طبيعي
    if (isValid) {
      item.closeStock = this.calculateClosingStock(
        item,
        undefined,
        item.productUnit,
      );
    }

    // if (field === 'staffMeal') {
    //   const quota = this.getWeeklyQuotaConfig(productId);
    //   console.log('qqq1', productId);

    //   console.log('qqq1', quota);

    //   if (quota && currentValue > quota.remaining) {
    //     console.log('qqq2', quota);
    //     handleForbiddenInput(
    //       `عذراً! الكمية المدخلة (${currentValue}) تتجاوز المتبقي من الحصة الأسبوعية (${quota.remaining}).\n` +
    //       `إجمالي الحصة: ${quota.amount} | المستخدم هذا الأسبوع: ${quota.used}`
    //     );
    //     return false;
    //   }
    // }
    // 1. جلب الحد الأقصى المسموح به للصنف والعمود الحالي
    // const maxAllowed = this.getMaxValue(this.combinedData[i].productId, field, this.branch.id);

    // // 2. فحص ما إذا كانت القيمة المدخلة حالياً تتجاوز الحد الأقصى (وأن هناك حداً أقصى معرّف بالفعل)

    // if (maxAllowed !== null && currentValue > maxAllowed) {

    //   // 3. فتح نافذة تنبيه تمنع الإدخال وتوضح الحد الأقصى
    //   const modalRef = this.modalService.open(AlertDialogComponent, {
    //     text: `عذراً، إدخال هذه الكمية ممنوع! الحد الأقصى المسموح به لـ هو ${maxAllowed} فقط.`
    //   });

    //   this.isModalOpen = true;

    //   // 4. تفريغ الحقل وإعادة حساب المخزون سواء ضغط على موافق أو أغلق النافذة
    //   const resetAndRecalculate = () => {
    //     if (subProduct) {
    //       this.combinedData[i].products[subProduct.i][field] = "";
    //     } else {
    //       this.combinedData[i][field] = "";
    //     }

    //     // إعادة حساب المخزون المغلق بعد تفريغ القيمة المرفوضة
    //     const updatedCloseStock = this.calculateClosingStock(this.combinedData[i], undefined, productUnit);
    //     this.combinedData[i].closeStock = updatedCloseStock;
    //     this.isModalOpen = false;
    //   };

    //   modalRef.result.then(resetAndRecalculate).catch(resetAndRecalculate);
    // }

    // let deductFromProduct
    // if (subProduct !== null) {
    //   deductFromProduct = subProduct.deductFromProduct
    // } else {
    //   deductFromProduct = item.deductFromProduct
    // }
    // const productIndex = this.combinedData.findIndex(p => p.productId === deductFromProduct);

    // if (item.isSales === true) {
    //   this.combinedData[i][field] = item[field] ?? '';
    //   this.processDirectTransfer();
    // const productUnit = this.combinedData[productIndex].productUnit ?? 1;
    // this.combinedData[productIndex].closeStock = this.calculateClosingStock(
    //   this.combinedData[productIndex],
    //   undefined,
    //   productUnit
    // );
    // return
    // }

    if (subProduct !== null) {
      subProduct[field] = subProduct[field] ?? '';
    } else {
      this.combinedData[i][field] = item[field] ?? '';
    }

    // 2. التحقق مما إذا كان المنتج "مبيعات" ويحتوي على مصفوفة خصومات
    // نستخدم الاختيار الشرطي (Optional Chaining) للوصول للخصومات بأمان
    const target = subProduct ?? item;
    const hasDeductions =
      target.deductions &&
      Array.isArray(target.deductions) &&
      target.deductions.length > 0;

    // if (item.isSales === true) {

    //   // 3. استدعاء المحرك الرئيسي لمعالجة كل الانتقالات المباشرة بناءً على المصفوفة
    //   this.processDirectTransfer();

    //   //  const productUnit = this.combinedData[productIndex].productUnit ?? 1;
    //   // this.combinedData[productIndex].closeStock = this.calculateClosingStock(
    //   //   this.combinedData[productIndex],
    //   //   undefined,
    //   //   productUnit
    //   // );
    //   return
    //   // 4. تحديث المخزون النهائي للمنتجات المتأثرة
    //   // ملاحظة: بما أن processDirectTransfer تقوم بتحديث المخزون داخلياً لكل منتج متأثر،
    //   // فلا حاجة لتكرار الكود هنا لكل منتج على حدة.
    // }
    const productUnit = item.productUnit ?? 1;

    // if (field === 'recieved') {
    //   this.combinedData[i].recieved = item.recieved;
    // } else {
    //   // Store other fields as-is or default to '-'
    //   this.combinedData[i][field] = item[field] ?? '';
    // }

    this.combinedData[i][field] = item[field] ?? '';

    if (subProduct) {
      if (
        Number(this.combinedData[i].products[subProduct.i][field] ?? 0) < 0 &&
        this.isAdmin === false
      ) {
        if (field !== 'transfer') {
          if (subProduct) {
            this.combinedData[i].products[subProduct.i][field] = '';
          } else {
            this.combinedData[i][field] = '';
          }
          // console.log("negative");

          // console.log(this.combinedData[i]);
          // this.combinedData[i].closeStock = this.calculateClosingStock(this.combinedData[i], undefined, productUnit);
          // return;
          // return
        }
      }
    } else {
      if (
        Number(this.combinedData[i][field] ?? 0) < 0 &&
        this.isAdmin === false
      ) {
        if (field !== 'transfer') {
          if (subProduct) {
            this.combinedData[i].products[subProduct.i][field] = '';
          } else {
            this.combinedData[i][field] = '';
          }
          // console.log("negative");

          // console.log(this.combinedData[i]);
          // this.combinedData[i].closeStock = this.calculateClosingStock(this.combinedData[i], undefined, productUnit);
          return;
        }
      }
    }

    // if (this.ifHaveNegativeValue()) {
    //   if (subProduct) {
    //     this.combinedData[i].products[subProduct.i][field] = ""
    //   }
    //   else {

    //     this.combinedData[i][field] = ""
    //   }
    //   console.log("negative");

    //   console.log(this.combinedData[i]);

    //   return
    // }

    // // Recalculate closeStock using productUnit
    // const updatedCloseStock = this.calculateClosingStock(this.combinedData[i], undefined, productUnit);
    // this.combinedData[i].closeStock = updatedCloseStock;

    const parentRow = this.combinedData[i];
    const editedRow = subProduct ? parentRow.products[subProduct.i] : parentRow;
    if (field === 'add') editedRow.dailyExcessQuantity = 0;
    this.settleNegativeClosingStock(parentRow, parentRow.products, editedRow.productId);

    // if (this.combinedData[i].closeStock < 0 && this.combinedData[i].isSales !== true && isUser === true) {

    //   const modalRef = this.modalService.open(AlertDialogComponent, {
    //     text: "يتم عمل جرد ميداني للصنف للتأكد من الكمية"
    //   });
    //   this.isModalOpen = true
    //   modalRef.result.then((result) => {
    //     if (subProduct) {
    //       this.combinedData[i].products[subProduct.i][field] = ""
    //     }
    //     else {

    //       this.combinedData[i][field] = ""
    //     }
    //     // this.combinedData[i][field] = ""
    //     const updatedCloseStock = this.calculateClosingStock(this.combinedData[i], undefined, productUnit);
    //     this.combinedData[i].closeStock = updatedCloseStock;
    //     this.isModalOpen = false

    //   })

    //   return
    // }

    ////
    // this.openModal(field, item, i, subProduct)

    if (
      field === 'add' ||
      field === 'transfer' ||
      field === 'dameged' ||
      field === 'recieved' ||
      field === 'freeIncrease' ||
      field === 'canceled'
    ) {
      // console.log("this.handleDilogReson", this.handleDilogReson);

      if (this.ifEnabledNoteFiled()) {
        // this.handleDilogReson = { field, item, i, subProduct }

        // if (field === 'add') {
        //   if (subProduct) {
        //     if (Number(item.products[subProduct.i][field] ?? 0) !== 0) {
        //       // this.showReasonDialog = true
        //       this.openModal(field, item, i, subProduct)
        //     }
        //   } else {
        //     if (Number(item[field] ?? 0) !== 0) {
        //       // this.showReasonDialog = true
        //       this.openModal(field, item, i, subProduct)

        //     }
        //   }
        // }

        if (field === 'freeIncrease') {
          if (subProduct) {
            if (Number(item.products[subProduct.i][field] ?? 0) !== 0) {
              this.openModal(field, item, i, subProduct);
            }
          } else {
            if (Number(item[field] ?? 0) !== 0) {
              this.openModal(field, item, i, subProduct);
            }
          }
        }

        if (field === 'canceled') {
          if (subProduct) {
            if (Number(item.products[subProduct.i][field] ?? 0) !== 0) {
              this.openModal(field, item, i, subProduct);
            }
          } else {
            if (Number(item[field] ?? 0) !== 0) {
              this.openModal(field, item, i, subProduct);
            }
          }
        }

        if (field === 'transfer') {
          if (Number(item[field] ?? 0) !== 0) {
            // this.showReasonDialog = true
            this.openModal(field, item, i, subProduct);
          }
          // if (subProduct) {
          //   if (Number(subProduct[field] ?? 0) !== 0) {
          //     // this.showReasonDialog = true
          //     this.openModal(field, item, i, subProduct)

          //   }
          // } else {
          //   if (Number(item[field] ?? 0) !== 0) {
          //     // this.showReasonDialog = true
          //     this.openModal(field, item, i, subProduct)

          //   }
          // }
        }

        if (field === 'dameged') {
          if (subProduct) {
            if (Number(item.products[subProduct.i][field] ?? 0) > 0) {
              // this.showReasonDialog = true
              this.openModal(field, item, i, subProduct);
            }
          } else {
            if (Number(item[field] ?? 0) > 0) {
              // this.showReasonDialog = true
              this.openModal(field, item, i, subProduct);
            }
          }
        }

        if (field === 'recieved') {
          if (subProduct) {
            const a = Number(item.products[subProduct.i][field] ?? 0);

            if (a !== 0) {
              // this.showReasonDialog = true
              this.openModal(field, item, i, subProduct, true);
            }
          } else {
            const a = Number(item[field] ?? 0);

            if (Number(item[field] ?? 0) !== 0) {
              // this.showReasonDialog = true
              this.openModal(field, item, i, subProduct, true);
            }
          }
        }

        // this.showReasonDialog = true

        // setTimeout(() => {
        //   const input = window.prompt(' السبب:');

        // if (input === null || input.length == 0) {
        //   // this.combinedData[i][field] = ""
        //   // تم الإلغاء من قبل المستخدم
        //   console.log("cenceled", this.combinedData[i]);

        //   return;
        // }

        // if (subProduct) {
        //   this.combinedData[i].products[subProduct.i].note = input
        // } else {
        //   this.combinedData[i].note = input
        // }
        // }, 0); // تأخير بسيط حتى لا يتعارض مع دورة حياة Angular

        // if (field === 'add' || field === 'damaged') {

        // }

        // const a = this.dialyNote.findIndex((data: any) => data.item.dailyReportId == item.dailyReportId)
        // if (a == -1) {

        //   item.note = input
        //   this.dialyNote.push({
        //     item: item,
        //     field: field
        //   })
        // } else {
        //   this.dialyNote[a] = {
        //     item: item,
        //     field: field
        //   }
        // }
      } else {
        if (subProduct) {
          this.combinedData[i].products[subProduct.i].note = undefined;
        } else {
          this.combinedData[i].note = undefined;
        }
        this.handleDilogReson = null;
      }
    }

    //////////++++

    // console.log("proccesed", this.combinedData[i]);
    // var meatId = "m1srRxKTFohPt84R9LIA";
    // var boxId = "DPQc6kiIuafANKf5G4Ra";
    // var cupId = "UTnRc0oWxnF8ndBPrcCW";
    // if (this.branch.data.city !== 'ryad') {
    //   meatId = "WMIfaxRKFwUZwI3o3CHk";
    //   boxId = "jmGKKo2k53rhgFzWbEkv"
    //   cupId = "H4g2FAvT5J32lBJFIGf4"
    // }

    // console.log("dddu5", subProduct);
    // // فقط إذا تم تعديل المبيعات للحم أو البوكس
    // if (field === 'sales' && (subProduct.productId === meatId || subProduct.productId === boxId)) {

    //   const meatIndex = this.combinedData.findIndex(p => p.productId === meatId);
    //   const boxIndex = this.combinedData.findIndex(p => p.productId === boxId);
    //   const cupIndex = this.combinedData.findIndex(p => p.productId === cupId);
    //   console.log("ddduM", meatIndex);
    //   console.log("ddduB", boxIndex);
    //   console.log("ddduC", cupIndex);
    //   if (meatIndex !== -1 && boxIndex !== -1 && cupIndex !== -1) {
    //     const meatSales = Number(this.combinedData[meatIndex].sales) || 0;
    //     const boxSales = Number(this.combinedData[boxIndex].sales) || 0;

    //     // 2 * مبيعات اللحم + 4 * مبيعات البوكس
    //     const calculatedStaffMeal = (meatSales * 2) + (boxSales * 4);

    //     // حفظ القيمة في الكاسات
    //     this.combinedData[cupIndex].staffMeal = calculatedStaffMeal;

    //     // تحديث المخزون الختامي للكاسات
    //     const cupUnit = this.combinedData[cupIndex].productUnit ?? 1;
    //     this.combinedData[cupIndex].closeStock = this.calculateClosingStock(
    //       this.combinedData[cupIndex],
    //       undefined,
    //       cupUnit
    //     );
    //   }
    // }

    this.processDirectTransfer();

    // if (hasNegativeDirectTransfer) {
    //   const modalRef = this.modalService.open(AlertDialogComponent, {
    //     text: 'يتم عمل جرد ميداني للصنف للتأكد من الكمية',
    //   });
    //   this.isModalOpen = true;
    //   modalRef.result.then(() => {
    //     if (subProduct) {
    //       this.combinedData[i].products[subProduct.i][field] = '';
    //     } else {
    //       this.combinedData[i][field] = '';
    //     }

    //     const updatedCloseStock = this.calculateClosingStock(
    //       this.combinedData[i],
    //       undefined,
    //       productUnit,
    //     );
    //     this.combinedData[i].closeStock = updatedCloseStock;
    //     if (subProduct) {
    //       subProduct.closeStock = this.calculateClosingStock(
    //         subProduct,
    //         undefined,
    //         subProduct.productUnit ?? 1,
    //       );
    //     }

    //     // إعادة حساب النواقص بعد مسح القيمة التي سببت المشكلة
    //     this.processDirectTransfer();
    //     this.isModalOpen = false;
    //   });
    //   return;
    // }

    // const meatId = "m1srRxKTFohPt84R9LIA"
    // const boxId = "DPQc6kiIuafANKf5G4Ra"
    // // إذا كان المنتج هو اللحم وتم تعديل المبيعات
    // if (field === 'sales' && (this.combinedData[i].productId === meatId || this.combinedData[i].productId === boxId)) {
    //   const meatSalesRaw = this.combinedData[i].sales;

    //   const cupIndex = this.combinedData.findIndex(p => p.productId === "UTnRc0oWxnF8ndBPrcCW");
    //   const boxIndex = this.combinedData.findIndex(p => p.productId === boxId);
    //   const meatIndex = this.combinedData.findIndex(p => p.productId === meatId);

    //   if (cupIndex !== -1) {
    //     const cupSales = Number(this.combinedData[cupIndex].staffMeal) || 0
    //     if (meatSalesRaw === null || meatSalesRaw === undefined || meatSalesRaw === '') {
    //       // إذا كانت المبيعات فارغة، اجعل staffMeal فارغة
    //       if (boxIndex !== -1 && meatIndex !== -1) {
    //         const meatSales = Number(this.combinedData[meatIndex].staffMeal) || 0
    //         const boxSales = Number(this.combinedData[boxIndex].staffMeal) || 0
    //         this.combinedData[cupIndex].staffMeal = meatSales + boxSales;
    //       }

    //     } else {
    //       const value = this.combinedData[i].productId === meatId ? 2 : 4
    //       // const calculated = this.combinedData[i].productId ===  meatId ? Number(meatSalesRaw) || 0 :
    //       // const meatSales = Number(meatSalesRaw) || 0;

    //       if (boxIndex !== -1 && meatIndex !== -1) {
    //         const meatSales = Number(this.combinedData[meatIndex].staffMeal) || 0
    //         const boxSales = Number(this.combinedData[boxIndex].staffMeal) || 0
    //         this.combinedData[cupIndex].staffMeal = (meatSales + boxSales) * value;
    //       }

    //       // this.combinedData[cupIndex].staffMeal = (this.combinedData[i].sales * value) + cupSales;
    //     }

    //     // تحديث المخزون الختامي لمنتج الكاسات
    //     const cupProductUnit = this.combinedData[cupIndex].productUnit ?? 1;
    //     this.combinedData[cupIndex].closeStock = this.calculateClosingStock(this.combinedData[cupIndex], undefined, cupProductUnit);
    //   }
    // }

    // if (field === 'sales' && this.combinedData[i].productId === "WMIfaxRKFwUZwI3o3CHk") {
    //   const meatSalesRaw = this.combinedData[i].sales;
    //   const cupIndex = this.combinedData.findIndex(p => p.productId === "H4g2FAvT5J32lBJFIGf4");

    //   if (cupIndex !== -1) {
    //     if (meatSalesRaw === null || meatSalesRaw === undefined || meatSalesRaw === '') {
    //       // إذا كانت المبيعات فارغة، اجعل staffMeal فارغة
    //       this.combinedData[cupIndex].staffMeal = '';
    //     } else {
    //       const meatSales = Number(meatSalesRaw) || 0;
    //       this.combinedData[cupIndex].staffMeal = meatSales * 2;
    //     }

    //     // تحديث المخزون الختامي لمنتج الكاسات
    //     const cupProductUnit = this.combinedData[cupIndex].productUnit ?? 1;
    //     this.combinedData[cupIndex].closeStock = this.calculateClosingStock(this.combinedData[cupIndex], undefined, cupProductUnit);
    //   }
    // }

    if (this.isDisabledDailyField() === false && this.isReadDailyMode == true) {
      const index = this.orderDailyToUpdate.findIndex(
        (data: any) => item.productId == data.productId,
      );
      if (index == -1) {
        this.orderDailyToUpdate.push(item);
      } else {
        this.orderDailyToUpdate[index] = item;
      }
      /////
    }
  }
  orderDailyToUpdate: any = [];

  async syncMonthlySummaries(batch: any, items: any[], date: Date) {
    if (!date || !items || items.length === 0) return;

    const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const dayKey = String(date.getDate()).padStart(2, '0');

    items.forEach((item: any) => {
      const productMonthlyRef = doc(
        this.apiService.db,
        'product_monthly_summaries',
        `${this.branch.id}_${monthKey}_${item.productId}`,
      );

      batch.set(
        productMonthlyRef,
        withActivityId({
          branchId: this.branch.id,
          productId: item.productId,
          month: monthKey,
          [`days.${dayKey}`]: {
            openingStock: Number(item.openingStockQnt || 0),
            received: Number(item.recieved || 0),
            add: Number(item.add || 0),
            dailyExcessQuantity: Number(item.dailyExcessQuantity || 0),
            sales: Number(item.sales || 0),
            staffMeal: Number(item.staffMeal || 0),
            transfer: Number(item.transfer || 0),
            directTransfer: Number(
              item.directTransfer || item.directTransfere || 0,
            ),
            damaged: Number(item.dameged || 0),
            canceled: Number(item.canceled || 0),
            freeIncrease: Number(item.freeIncrease || 0),
            closeStock: Number(item.closeStock || 0),
          },
        }),
        { merge: true },
      );
    });
  }

  /**
   * Saves one daily inventory report and its opening balances.
   * 1. Prevent overlapping saves and confirm the entered report.
   * 2. Recheck branch access and new opening balances against server records.
   * 3. Queue the report, balance, summary, and update markers in one batch.
   * 4. Commit the batch and consume a matching attempt after success.
   */
  async saveDaily() {
    // STEP 1: A second click must not start another save from the same stale rows.
    if (this.isLoading) return;
    const reportDay = this.dateToAddInDaily
      ? transferDate(this.dateToAddInDaily)
      : '';
    const confirmed = confirm(`هل انت متأكد من تسجيل جميع الاستلامات`);
    if (!confirmed) {
      return;
    }
    const confirmed1 = confirm(
      `هل انت متأكد من جميع الادخالات لايمكن التعديل بعد الحفظ`,
    );
    if (!confirmed1) {
      return;
    }

    this.isLoading = true;

    const groupedChildren = new Map<string, any[]>(
      this.combinedData.filter((row: any) => row.products?.length)
        .map((row: any) => [row.productId, row.products] as [string, any[]]),
    );
    const newCombinedData = this.dailyReportTransactions.flattenForSave(
      this.combinedData,
    );
    const initiallyAppliedNet =
      this.transferDayDate === reportDay
        ? this.transferDayState['acceptedNet'] || {}
        : {};
    const baseTransfers = new Map(
      newCombinedData.map((row: any) => [
        row.productId,
        Number(row.transfer || 0) -
          Number(initiallyAppliedNet[row.productId] || 0),
      ]),
    );

    try {
      // STEP 2: An old open tab must not submit after a ban or attempt expiry.
      if (!this.isAdmin) {
        const [currentBranch, currentAttempt] = await Promise.all([
          getDocFromServer(doc(this.apiService.db, 'branches', this.branch.id)),
          getDocFromServer(
            doc(this.apiService.db, 'banAttempts', this.branch.id),
          ),
        ]);
        if (typeof currentBranch.data()?.['ban'] === 'string')
          throw new Error('الفرع محظور حاليًا.');
        const attempt = currentAttempt.data();
        if (
          attempt?.['status'] === 'active' &&
          attempt['expiresAt']?.toMillis?.() <= Date.now()
        ) {
          throw new Error('انتهت المحاولة الإضافية.');
        }
      }
      // A stale page must not create another opening balance.
      const { toCreate: openStockToAdd, toUpdate: openStockToUpdate } =
        this.dailyReportTransactions.prepareOpeningStockChanges(
          newCombinedData,
          this.branch.id,
          this.selectedType.id,
        );
      if (openStockToAdd.length) {
        const existing = await getDocsFromServer(
          query(
            collection(this.apiService.db, collectionNames.openingStock),
            where('branchId', '==', this.branch.id),
            where('typeId', '==', this.selectedType.id),
          ),
        );
        const existingProductIds = new Set(
          existing.docs.map((stock) => stock.data()['productId']),
        );
        const newProductIds = new Set<string>();
        for (const stock of openStockToAdd) {
          if (
            existingProductIds.has(stock.productId) ||
            newProductIds.has(stock.productId)
          ) {
            throw new Error(
              'تغير الرصيد الافتتاحي لبعض الأصناف. حدّث الصفحة قبل حفظ الجرد.',
            );
          }
          newProductIds.add(stock.productId);
        }
      }

      // STEP 3: Queue related inventory writes together.
      const reportTimestamp = this.dateToAddInDaily
        ? Timestamp.fromDate(this.dateToAddInDaily)
        : undefined;
      this.dailyReportUpdates = await this.dailyReportService.getLastupdate(
        this.branch.id,
        Timestamp.fromDate(this.normalizeDate(this.dateToAddInDaily!!)),
        this.apiService,
      );
      const currentUser = await this.authService.getCurrentUser();
      if (
        !currentUser ||
        (!this.authService.isAdmin(currentUser) &&
          this.branch.data.authUid &&
          currentUser.uid !== this.branch.data.authUid)
      ) {
        throw new Error('حسابك لا يملك صلاحية حفظ جرد هذا الفرع.');
      }
      await runTransaction(this.apiService.db, async (transaction) => {
        const dayRef = doc(
          this.apiService.db,
          'inventoryTransferDays',
          transferDayId(this.branch.id, reportDay),
        );
        const markerRef = doc(
          this.apiService.db,
          'dailyReportsDates',
          `${this.branch.id}_${this.selectedType.id}_${reportDay}`,
        );
        const previousDate = new Date(
          Date.parse(`${reportDay}T00:00:00Z`) - 86400000,
        )
          .toISOString()
          .slice(0, 10);
        const previousRef = doc(
          this.apiService.db,
          'inventoryTransferDays',
          transferDayId(this.branch.id, previousDate),
        );
        const [daySnapshot, previousSnapshot, markerSnapshot] =
          await Promise.all([
            transaction.get(dayRef),
            transaction.get(previousRef),
            transaction.get(markerRef),
          ]);
        if (markerSnapshot.exists())
          throw new Error('تم حفظ جرد هذا اليوم بالفعل. حدّث الصفحة.');
        const previous = previousSnapshot.data();
        const previousPendingUntil = Object.keys(
          previous?.['pendingProducts'] || {},
        ).reduce(
          (latest, productId) =>
            Math.max(
              latest,
              previous?.['pendingDeadlines']?.[productId]?.toMillis?.() ??
                transferExpiry(previousDate).toMillis(),
            ),
          0,
        );
        if (previousPendingUntil > Date.now()) {
          throw new Error(
            'انتظر رد الفرع المستلم على تحويل الأمس أو نهاية اليوم.',
          );
        }
        const dayState = daySnapshot.data() || {};
        const currentNet = dayState['acceptedNet'] || {};
        for (const row of newCombinedData) {
          const children = groupedChildren.get(row.productId);
          const expectedTransfer =
            Number(baseTransfers.get(row.productId) || 0) +
            Number(currentNet[row.productId] || 0);
          if (Number(row.transfer || 0) !== expectedTransfer) {
            row.transfer = expectedTransfer;
          }
          const reserved = Number(
            dayState['reservedQuantities']?.[row.productId] || 0,
          );
          row.pendingTransferQty = reserved;
          if (!row.parentProduct || !groupedChildren.has(row.parentProduct)) {
            this.settleNegativeClosingStock(
              row, children, dayState['addProducts']?.[row.productId],
            );
          }
        }
        for (const stock of openStockToAdd) {
          const matchingRow = newCombinedData.find(
            (row) => row.productId === stock.productId,
          );
          if (matchingRow) stock.openingStockQnt = matchingRow.closeStock;
        }
        // Transfer requests are sent independently; this transaction saves only the daily report.
        const batch = transaction;

        // =========================================================
        // 🔥 [تحديث الحصة الأسبوعية weekly_quota مع الاعتماد على تاريخ المنتج]
        // =========================================================
        if (this.weeklyQuotaRules && this.weeklyQuotaRules.length > 0) {
          this.weeklyQuotaRules.forEach((rule) => {
            if (
              rule.action === 'weekly_quota' &&
              rule.branchId === this.branch.id &&
              rule.products
            ) {
              let hasProductUpdates = false;

              const updatedProducts = rule.products.map((prod: any) => {
                // البحث عن المنتج في البيانات التي يدخلها المستخدم حالياً
                const matchingEnteredItem = newCombinedData.find(
                  (item) =>
                    item.productId === prod.productId ||
                    item.itemId === prod.productId,
                );

                if (
                  matchingEnteredItem &&
                  matchingEnteredItem.staffMeal &&
                  Number(matchingEnteredItem.staffMeal) > 0
                ) {
                  hasProductUpdates = true;

                  const newlyAdded = Number(matchingEnteredItem.staffMeal);

                  // 🕒 المقارنة تعتمد أولاً على تاريخ المنتج الخاص (prod.updatedAt)
                  // وفي حال عدم وجوده يتم الرجوع لتاريخ المستند الكلي (rule.updateAt)
                  const productLastUpdate = prod.updatedAt || rule.updateAt;
                  const isNewWeekReset = productLastUpdate
                    ? this.isNewWeek(productLastUpdate)
                    : false;

                  // إذا كنا في أسبوع جديد لهذا المنتج يتم تصفير الـ used القديم
                  const previousUsed = isNewWeekReset ? 0 : prod.used || 0;

                  return {
                    ...prod,
                    used: previousUsed + newlyAdded, // إضافة الكمية الجديدة فوق القيمة المستهلكة
                    updatedAt: new Date().toISOString(), // 🕒 تحديث تاريخ هذا المنتج بالذات للآن
                  };
                }
                return prod;
              });

              // إذا تم إدخال وجبة موظف لأي منتج تابع لهذه القاعدة، يتم إضافة التحديث للـ Batch
              if (hasProductUpdates && rule.id) {
                const quotaDocRef = doc(
                  this.apiService.db,
                  'column_constraints',
                  rule.id,
                );
                batch.update(
                  quotaDocRef,
                  withActivityId({
                    products: updatedProducts,
                    updateAt: new Date().toISOString(), // تحديث تاريخ المستند العام أيضاً
                  }),
                );
              }
            }
          });
        }
        // =========================================================

        openStockToUpdate.forEach((item: any) => {
          if (item.openingStockId) {
            const docRef2 = doc(
              this.apiService.db,
              collectionNames.openingStock,
              item.openingStockId,
            );
            batch.update(
              docRef2,
              withActivityId({
                updatedAt: Timestamp.now(),
                openingStockQnt: item.closeStock,
              }),
            );
          }
        });

        // if (openStockToAdd.length == 0) {
        const firestoreTimestamp = reportTimestamp;

        this.dailyReportTransactions.queueDailyReports(
          batch,
          this.apiService.db,
          this.branch.id,
          this.selectedType.id,
          firestoreTimestamp,
          newCombinedData,
          reportDay,
        );
        this.dailyReportTransactions.queueMonthlySummaries(
          batch,
          this.apiService.db,
          this.branch.id,
          newCombinedData,
          this.dateToAddInDaily || new Date(),
        );

        ///
        // }
        openStockToAdd.forEach((item: any) => {
          const summaryRef = doc(
            this.apiService.db,
            collectionNames.openingStock,
            `${this.branch.id}_${this.selectedType.id}_${item.productId}`,
          );
          batch.set(summaryRef, withActivityId(item));
        });
        // }

        this.dailyReportTransactions.queueUpdateMarkers(
          batch,
          this.apiService.db,
          this.branch.id,
          this.selectedType.id,
          this.dailyReportUpdates.id,
          firestoreTimestamp,
        );
        // STEP 4: Only a committed report may consume a matching daily-inventory attempt.
      });
      if (this.selectedType.id === '5' && reportTimestamp) {
        try {
          await this.dailyReportTransactions.consumeDailyInventoryAttempt(
            this.apiService.db,
            this.branch.id,
            reportDay,
          );
        } catch (attemptError) {
          // NOTE: The saved report remains valid; the expiry job also checks its marker.
          console.error(
            'Unable to close daily-inventory attempt after save:',
            attemptError,
          );
        }
      }
      this.dailyReportService.invalidateReportCache(
        this.branch.id,
        this.selectedType.id,
        this.dateToAddInDaily || new Date(),
      );
      // this.dailyReportService.addDataToLocal(dailyReportToSaveLocally, this.dailyReportService.getDateKey(this.dateToAddInDaily!), this.selectedType.id, this.branch.id)
      alert('يعطيك العافية تم التحديث بنجاح');
      window.location.reload();
    } catch (error) {
      console.error('فشل حفظ الجرد اليومي:', error);
      alert(
        error instanceof Error
          ? error.message
          : 'تعذر حفظ الجرد اليومي. حاول مرة أخرى.',
      );
    } finally {
      this.isLoading = false;
    }
  }

  selectedDateToAddObject: any;

  async onDailyDateChange($event: any) {
    // this.dialyNote = []
    this.isReadDailyMode = true;
    this.dailyReports = [];
    this.combinedData = [];
    // console.log($event.date.toDate());

    this.dateToAddInDaily = $event;

    this.selectedDateToAddObject = this.dailyReportsDates1.find(
      (report: any) => {
        const reportDate = report.date.toDate(); // تحويل من Firestore Timestamp إلى JavaScript Date
        reportDate.setHours(0, 0, 0, 0); // تجاهل الوقت
        return reportDate.getTime() === this.dateToAddInDaily!.getTime();
      },
    );
    // if (this.selectedDateToAddObject) {

    //   if (this.selectedDateToAddObject.note) {
    //     this.dialyNote = this.selectedDateToAddObject.note
    //   }
    // }

    // const now = $event
    // const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
    // const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59); // last day of month

    this.isLoading = true;
    await this.getDailyReports($event, $event);

    this.combineDataWithReports();
    this.orderDailyToUpdate = [];

    this.combinedData.forEach((data: any) => {
      if (data.note) {
        this.dialyNote.push(data);
      }
    });

    this.isLoading = false;
  }

  async deleteMultipleCollections(): Promise<void> {
    this.isLoading = true;
    const collections = [
      'openingStock',
      'dailyReports',
      'dailyReportsDates',
      collectionNames.dailyReportsUpdates,
    ];

    try {
      for (const colName of collections) {
        const snapshot = await getDocs(collection(this.apiService.db, colName));
        const deletePromises = snapshot.docs.map((document) => {
          return deleteDoc(doc(this.apiService.db, colName, document.id));
        });
        await Promise.all(deletePromises);
      }
    } catch (error) {
      console.error('❌ حدث خطأ أثناء الحذف:', error);
    } finally {
      this.isLoading = false;
    }
  }

  async resetAllDailyReportForThisBranch(): Promise<void> {
    this.isLoading = true;
    const collections = [
      'openingStock',
      'dailyReports',
      'dailyReportsDates',
      collectionNames.dailyReportsUpdates,
    ];

    try {
      for (const colName of collections) {
        const colRef = collection(this.apiService.db, colName);
        const q = query(colRef, where('branchId', '==', this.branch.id)); // فلترة حسب branchId
        const snapshot = await getDocs(q);

        const deletePromises = snapshot.docs.map((document) => {
          return deleteDoc(doc(this.apiService.db, colName, document.id));
        });

        await Promise.all(deletePromises);
      }
    } catch (error) {
      console.error('❌ حدث خطأ أثناء الحذف:', error);
    } finally {
      this.isLoading = false;
    }
  }

  async resetAllDailyReportForThisBranchAndSelectedDate(): Promise<void> {
    this.isLoading = true;
    const collections = [
      // 'openingStock',
      'dailyReports',
      'dailyReportsDates',
      collectionNames.dailyReportsUpdates,
    ];

    try {
      // const colRef1 = collection(this.apiService.db, 'dailyReports');
      // const q1 = query(colRef1,
      //   where("branchId", "==", this.branch.id),

      // ); // فلترة حسب branchId
      // const snapshot1 = await getDocs(q1);
      // var reports = snapshot1.docs.map(doc => ({
      //   id: doc.id,
      //   ...doc.data() as any
      // }));

      // // تجميع حسب date
      // const groupedByDate: { [date: string]: any[] } = {};

      // let productsHaveSubProducts: any[] = [];
      // let idsToDelete: any[] = [];

      // reports.forEach((item: any, index1: number) => {
      //   if (item.parentProduct) {
      //     const parentProduct1 = reports.find((element: any) => element.productId == item.parentProduct);

      //     if (parentProduct1) {
      //       const index = productsHaveSubProducts.findIndex((d: any) => d.productId == item.parentProduct);

      //       // استبعاد بعض الحقول من المنتج الفرعي
      //       const {
      //         openingStockId, openingStockQnt, recieved, transfer, closeStock, productName1, productUnit,
      //         ...filteredItem
      //       } = item;

      //       // استبعاد الحقول من المنتج الرئيسي
      //       const {
      //         add, dameged, parentProduct, sales, staffMeal, ...filteredParent
      //       } = parentProduct1;

      //       if (index != -1) {
      //         productsHaveSubProducts[index].products.push(filteredItem);
      //       } else {
      //         filteredParent.products = [filteredItem];
      //         productsHaveSubProducts.push(filteredParent);
      //       }

      //       idsToDelete.push(item.productId);
      //     }
      //   }
      // });

      // // إزالة العناصر الفرعية من القائمة الأصلية
      // reports = reports
      //   .filter((item: any) => !idsToDelete.includes(item.productId))
      //   .concat(productsHaveSubProducts); // إضافة المجموعات الجديدة

      // const groupedByProductId = new Map();

      // reports.forEach(item => {
      //   const existing = groupedByProductId.get(item.productId);

      //   // إذا كان المنتج الحالي يحتوي على منتجات فرعية أو لم تتم إضافته بعد
      //   if (!existing || (item.products?.length && (!existing.products || existing.products.length === 0))) {
      //     groupedByProductId.set(item.productId, item);
      //   }
      // });

      // // إعادة تعيين combinedData فقط إلى المنتجات المرغوبة
      // reports = Array.from(groupedByProductId.values());

      // for (const report of reports) {
      //   const date = report.date.toDate();
      //   const dateKey = date.getFullYear() + '-' +
      //     String(date.getMonth() + 1).padStart(2, '0') + '-' +
      //     String(date.getDate()).padStart(2, '0'); // YYYY-MM-DD

      //   if (!groupedByDate[dateKey]) {
      //     groupedByDate[dateKey] = [];
      //   }

      //   groupedByDate[dateKey].push(report);
      // }

      // for (const dateKey in groupedByDate) {
      //   const items = groupedByDate[dateKey];
      //   console.log("تاريخ:", dateKey);
      //   console.log("العناصر:", items);

      //   for (const item of items) {

      //   }
      // }

      // console.log('groupedByDate', groupedByDate);

      for (const colName of collections) {
        const colRef = collection(this.apiService.db, colName);
        const q = query(
          colRef,
          where('branchId', '==', this.branch.id),
          where('date', '>=', Timestamp.fromDate(this.dateToAddInDaily!)),
          where('date', '<=', Timestamp.fromDate(this.dateToAddInDaily!)),
        ); // فلترة حسب branchId
        const snapshot = await getDocs(q);

        const deletePromises = snapshot.docs.map((document) => {
          //  console.log("ddddaaa",document)
          return deleteDoc(doc(this.apiService.db, colName, document.id));
        });

        await Promise.all(deletePromises);
      }
    } catch (error) {
      console.error('❌ حدث خطأ أثناء الحذف:', error);
    } finally {
      this.isLoading = false;
    }
  }

  getItemsInPreviousMonthFromServer(items: any[], serverDate: Date): any[] {
    const startOfPrevMonth = new Date(
      serverDate.getFullYear(),
      serverDate.getMonth() - 1,
      1,
      0,
      0,
      0,
    );
    const endOfPrevMonth = new Date(
      serverDate.getFullYear(),
      serverDate.getMonth(),
      0,
      23,
      59,
      59,
    );

    return items
      .filter((item) => {
        const itemDate = item.date?.toDate?.();
        return (
          itemDate instanceof Date &&
          itemDate >= startOfPrevMonth &&
          itemDate <= endOfPrevMonth
        );
      })
      .map((item) => {
        const dateObj = item.date.toDate();
        const readableDate = this.formatDateOnly(dateObj); // مثل: "2025-06-14"
        return { ...item, readableDate };
      });
  }
  formatDateOnly(date: Date): string {
    const year = date.getFullYear();
    const month = ('0' + (date.getMonth() + 1)).slice(-2);
    const day = ('0' + date.getDate()).slice(-2);
    return `${year}-${month}-${day}`;
  }

  async deleteOldDailyReportsDatesIfSixthOfMonth() {
    try {
      // 1. الحصول على وقت السيرفر
      const tempRef = doc(this.apiService.db, 'temp', 'serverTime');
      const tempSnap = await getDoc(tempRef);
      const serverDate = tempSnap.data()?.['serverTime']?.toDate?.();

      if (!(serverDate instanceof Date)) {
        console.error('فشل في الحصول على وقت السيرفر');
        return;
      }

      // 2. التحقق من اليوم
      if (serverDate.getDate() < 6) {
        const start = new Date(serverDate.getFullYear() - 5, 1, 1, 0, 0, 0);
        const end = new Date(
          serverDate.getFullYear(),
          serverDate.getMonth(),
          0,
          23,
          59,
          59,
        );
        return;
      }

      // 3. تحديد المستندات القديمة من dailyReportsDates
      const itemToDelete = this.getItemsInPreviousMonthFromServer(
        this.dailyReportsDates1,
        serverDate,
      );
      const deleteRefs: DocumentReference[] = [];
      if (itemToDelete.length == 0) {
        return;
      }

      itemToDelete.forEach((item: any) => {
        if (item?.id) {
          deleteRefs.push(
            doc(this.apiService.db, 'dailyReportsDates', item.id),
          );
        }
      });

      // 4. حذف dailyReports القديمة
      const start = new Date(serverDate.getFullYear() - 5, 1, 1, 0, 0, 0);
      const end = new Date(
        serverDate.getFullYear(),
        serverDate.getMonth(),
        0,
        23,
        59,
        59,
      );

      const q = query(
        collection(this.apiService.db, collectionNames.dailyReports),
        where('branchId', '==', this.branch.id),
        where('typeId', '==', this.selectedType.id),
        where('date', '>=', Timestamp.fromDate(start)),
        where('date', '<=', Timestamp.fromDate(end)),
      );

      const snapshot = await getDocs(q);
      snapshot.docs.forEach((docSnap) => deleteRefs.push(docSnap.ref));

      // 5. حذف dailyReportsUpdates القديمة
      const q1 = query(
        collection(this.apiService.db, collectionNames.dailyReportsUpdates),
        where('branchId', '==', this.branch.id),
        where('date', '>=', Timestamp.fromDate(start)),
        where('date', '<=', Timestamp.fromDate(end)),
      );

      const snapshot1 = await getDocs(q1);
      snapshot1.docs.forEach((docSnap) => deleteRefs.push(docSnap.ref));

      // 6. حذف على دفعات من 300
      const chunkSize = 300;
      for (let i = 0; i < deleteRefs.length; i += chunkSize) {
        const chunk = deleteRefs.slice(i, i + chunkSize);
        const batch = writeBatch(this.apiService.db);
        chunk.forEach((ref) => batch.delete(ref));

        try {
          await batch.commit();
        } catch (error) {
          console.error(`❌ خطأ في دفعة ${i / chunkSize + 1}:`, error);
        }
      }

      const startOfPrevMonth = new Date(
        serverDate.getFullYear(),
        serverDate.getMonth() - 1,
        1,
      );
      const endOfPrevMonth = new Date(
        serverDate.getFullYear(),
        serverDate.getMonth(),
        0,
        23,
        59,
        59,
      );

      const filtered = this.filteredLocalReports.filter((item: any) => {
        const itemDate = new Date(item.date); // لأن date عبارة عن string
        return !(itemDate >= startOfPrevMonth && itemDate <= endOfPrevMonth);
      });
      this.dailyReportService.saveToLocal(filtered);
      window.location.reload();
    } catch (error) {
      console.error('❌ حدث خطأ أثناء حذف التواريخ القديمة:', error);
    }
  }

  // async deleteOldDailyReportsDatesIfSixthOfMonth() {
  //   try {
  //     // 1. الحصول على وقت السيرفر
  //     const tempRef = doc(this.apiService.db, 'temp', 'serverTime');
  //     const serverTimestamp = Timestamp.now();
  //     // await setDoc(tempRef, { serverTime: serverTimestamp });

  //     const tempSnap = await getDoc(tempRef);
  //     const serverDate = tempSnap.data()?.['serverTime']?.toDate?.();
  //     console.log("serverTime", serverDate);

  //     if (!(serverDate instanceof Date)) {
  //       console.error('فشل في الحصول على وقت السيرفر');
  //       return;
  //     }

  //     // 2. تحقق من أن اليوم هو السادس
  //     console.log(serverDate.getDate());

  //     if (serverDate.getDate() < 6) {
  //       console.log('اليوم ليس السادس، لا حاجة للحذف.');
  //       let start = new Date(serverDate.getFullYear() - 5, 1, 1, 0, 0, 0);
  //       let end = new Date(serverDate.getFullYear(), serverDate.getMonth(), 0, 23, 59, 59); // last day of month

  //       console.log("start", start);
  //       console.log("end", end);

  //       return;
  //     }

  //     // 3. حضّر البيانات للحذف
  //     const batch = writeBatch(this.apiService.db);
  //     let deletedCount = 0;

  //     const itemToDelete = this.getItemsInPreviousMonthFromServer(this.dailyReportsDates1, serverDate)
  //     console.log("filterd: : ", itemToDelete);

  //     itemToDelete.forEach((item: any) => {
  //       console.log("DATE", item);
  //       const reportDate = item.date.toDate()

  //       console.log("DATE", reportDate);

  //       const isPreviousMonth = reportDate instanceof Date &&
  //         (reportDate.getFullYear() <= serverDate.getFullYear() &&
  //           (
  //             reportDate.getMonth() < serverDate.getMonth()));

  //       if (isPreviousMonth && item.id) {
  //         const docRef = doc(this.apiService.db, 'dailyReportsDates', item.id);
  //         batch.delete(docRef);
  //         deletedCount++;
  //       }
  //     });

  //     // 4. تنفيذ الحذف إذا كان هناك شيء للحذف
  //     if (deletedCount > 0) {

  //       let start = new Date(serverDate.getFullYear() - 5, 1, 1, 0, 0, 0);
  //       let end = new Date(serverDate.getFullYear(), serverDate.getMonth(), 0, 23, 59, 59); // last day of month

  //       const q = query(
  //         collection(this.apiService.db, collectionNames.dailyReports),
  //         where("branchId", "==", this.branch.id),
  //         where("typeId", "==", this.selectedType.id),
  //         where("date", ">=", Timestamp.fromDate(start)),
  //         where("date", "<=", Timestamp.fromDate(end)),
  //       );

  //       const snapshot = await getDocs(q);
  //       const dailyReportsToDelete = snapshot.docs.map(doc =>

  //       ({
  //         id: doc.id,
  //         date: doc.data()['date'].toDate(),
  //       }))
  //       console.log('dailyReportsToDelete', dailyReportsToDelete);

  //       dailyReportsToDelete.forEach((item: any) => {
  //         const docRef = doc(this.apiService.db, collectionNames.dailyReports, item.id);
  //         batch.delete(docRef);
  //       })

  //       let start1 = new Date(serverDate.getFullYear() - 5, 1, 1, 0, 0, 0);
  //       let end1 = new Date(serverDate.getFullYear(), serverDate.getMonth(), 0, 23, 59, 59); // last day of month

  //       const q1 = query(
  //         collection(this.apiService.db, collectionNames.dailyReportsUpdates),
  //         where("branchId", "==", this.branch.id),
  //         where("date", ">=", Timestamp.fromDate(start1)),
  //         where("date", "<=", Timestamp.fromDate(end1)),
  //       );

  //       const snapshot1 = await getDocs(q1);
  //       const dailyReportsUpdateToDelete1 = snapshot1.docs.map(doc => ({
  //         id: doc.id,
  //       }))
  //       console.log('dailyReportsUpdateToDelete1', dailyReportsUpdateToDelete1);

  //       dailyReportsUpdateToDelete1.forEach((item: any) => {
  //         const docRef = doc(this.apiService.db, collectionNames.dailyReportsUpdates, item.id);
  //         batch.delete(docRef);
  //       })

  //       console.log(`تم حذف ${dailyReportsUpdateToDelete1.length} من   التحديثات للجرد اليومي القديمة.`);

  //       await batch.commit();
  //       console.log(`تم حذف ${deletedCount} من التواريخ القديمة.`);
  //       window.location.reload()
  //     } else {
  //       console.log('لا توجد تواريخ قديمة للحذف.');
  //     }

  //   } catch (error) {
  //     console.error('حدث خطأ أثناء حذف التواريخ القديمة:', error);
  //   }
  // }

  exportPdfDaily() {
    const pdfService = new PdfService();

    const formattedDate = `${this.dateToAddInDaily!.getFullYear()}-${String(this.dateToAddInDaily!.getMonth() + 1).padStart(2, '0')}-${String(this.dateToAddInDaily!.getDate()).padStart(2, '0')}`;
    pdfService.exportPDF5(
      this.dailyRowsForExport(this.combinedData),
      formattedDate,
      this.branch.data.name,
      this.dialyNote,
    );
    // pdfService.exportPDF5(this.combinedData)

    // pdfService.exportDaily()
  }

  groupedDailyDates: Record<
    string,
    {
      dates: string[];
      fullyFilled: boolean;
      hasBeenExported: boolean;
      hasBeenExportedNotes: boolean;
    }
  > = {};

  groupDatesByMonth() {
    const grouped: Record<
      string,
      {
        dates: string[];
        fullyFilled: boolean;
        hasBeenExported: boolean;
        hasBeenExportedNotes: boolean;
      }
    > = {};

    // قراءة التواريخ المصدّرة مسبقًا من localStorage
    const exportedDates: string[] = JSON.parse(
      activityStorage.getItem('exportedDailyDates') || '[]',
    );
    const exportedDatesNotes: string[] = JSON.parse(
      activityStorage.getItem('exportedDailyDatesNotes') || '[]',
    );

    for (const dateStr of this.dailyReportsDates) {
      const date = new Date(dateStr);
      const year = date.getFullYear();
      const month = date.getMonth() + 1; // 1-based month
      const key = `${year}-${month}`;

      if (!grouped[key]) {
        grouped[key] = {
          dates: [],
          fullyFilled: false,
          hasBeenExported: false,
          hasBeenExportedNotes: false,
        };
      }

      grouped[key].dates.push(dateStr);
    }

    for (const key in grouped) {
      const [yearStr, monthStr] = key.split('-');
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10);
      const totalDays = new Date(year, month, 0).getDate();
      const daysSet = new Set<number>();

      for (const dateStr of grouped[key].dates) {
        const date = new Date(dateStr);
        daysSet.add(date.getDate());
      }

      grouped[key].fullyFilled = daysSet.size === totalDays;

      // تحقق إذا تم تصدير كل تواريخ هذا الشهر مسبقًا
      const allExported = exportedDates.includes(key);
      grouped[key].hasBeenExported = allExported;

      const allExportedNotes = exportedDatesNotes.includes(key);
      grouped[key].hasBeenExportedNotes = allExportedNotes;
    }

    this.groupedDailyDates = grouped;
  }

  // groupDatesByMonth(): Record<string, { dates: string[]; fullyFilled: boolean }> {
  //   const grouped: Record<string, { dates: string[]; fullyFilled: boolean }> = {};

  //   for (const dateStr of this.dailyReportsDates) {
  //     const date = new Date(dateStr);
  //     const year = date.getFullYear();
  //     const month = date.getMonth() + 1; // 1-based month
  //     const day = date.getDate();
  //     const key = `${year}-${month}`;

  //     if (!grouped[key]) {
  //       grouped[key] = { dates: [], fullyFilled: false };
  //     }

  //     grouped[key].dates.push(dateStr);
  //   }

  //   // بعد التجميع، نحسب إذا كان كل شهر مكتمل
  //   for (const key in grouped) {
  //     const [yearStr, monthStr] = key.split("-");
  //     const year = parseInt(yearStr, 10);
  //     const month = parseInt(monthStr, 10);
  //     const totalDays = new Date(year, month, 0).getDate(); // ✅ عدد أيام الشهر
  //     const daysSet = new Set<number>();

  //     for (const dateStr of grouped[key].dates) {
  //       const date = new Date(dateStr);
  //       daysSet.add(date.getDate());
  //     }

  //     grouped[key].fullyFilled = daysSet.size === totalDays;
  //     if key in local  grouped[key].hasbeenexported =true

  //   }

  //   return grouped;
  // }

  getFullyFilledMonths(): { month: number; year: number }[] {
    const monthMap = new Map<string, Set<number>>();

    for (const dateStr of this.dailyReportsDates) {
      const date = new Date(dateStr);
      const year = date.getFullYear();
      const month = date.getMonth(); // 0 = Jan, 5 = Jun, etc.
      const day = date.getDate();
      const key = `${year}-${month}`;

      if (!monthMap.has(key)) {
        monthMap.set(key, new Set<number>());
      }
      monthMap.get(key)!.add(day);
    }

    const result: { month: number; year: number }[] = [];

    for (const [key, daysSet] of monthMap.entries()) {
      const [yearStr, monthStr] = key.split('-');
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10);
      const daysInMonth = new Date(year, month + 1, 0).getDate();

      if (daysSet.size === daysInMonth) {
        result.push({ year, month });
      }
    }

    return result;
  }

  /**
   * Exports the selected month of daily reports and remembers the export locally.
   * 1. Load and combine each requested day's saved report.
   * 2. Apply branch-only stock visibility to PDF copies and generate the file.
   * 3. Record the exported month and refresh the available groups.
   */
  async exportallPdfDaily(date: string, dates: any) {
    // STEP 1: Assemble the saved daily reports for this export.
    this.isLoading = true;
    const pdfService = new PdfService();
    let finalData: { date: string; data: any }[] = [];

    for (const element of dates) {
      // this.dateToAddInDaily = element;
      const dailyReportUpdates = await this.dailyReportService.getLastupdate(
        this.branch.id,
        Timestamp.fromDate(this.normalizeDate(element)),
        this.apiService,
      );

      const dailyReports = await this.dailyReportService.getData(
        this.selectedType.id,
        this.branch.id,
        element,
        element,
        dailyReportUpdates,
        this.apiService,
      );

      const date = this.dailyReportService.getDateKey(element);

      finalData.push({
        data: this.returnCombineDataWithReports(dailyReports),
        date: date,
      });
    }

    this.isReadDailyMode = true;
    // اطبع النتيجة للتأكد

    // إنشاء PDF واحد للشهر كله
    // STEP 2: Hide stock values only in the branch's PDF data.
    pdfService.exportMonthlyReport(
      date,
      finalData.map((report) => ({
        ...report,
        data: this.dailyRowsForExport(report.data),
      })),
      this.branch.data.name,
    );

    // STEP 3: Remember the exported month for the existing monthly controls.
    /// Start save localy
    const key = 'exportedDailyDates';

    // 1. جلب القيمة الحالية من localStorage (كـ JSON array)
    const existing = JSON.parse(activityStorage.getItem(key) || '[]');

    // 2. التأكد من أنها مصفوفة
    if (!Array.isArray(existing)) {
      console.warn(`${key} is corrupted. Resetting.`);
      activityStorage.setItem(key, JSON.stringify([date]));
      return;
    }

    // 3. إضافة التاريخ فقط إذا لم يكن موجودًا
    if (!existing.includes(date)) {
      existing.push(date);
      activityStorage.setItem(key, JSON.stringify(existing));
    }
    ///
    this.isLoading = false;
    this.groupDatesByMonth();
  }

  async exportallNotesPdfDaily(date: string, dates: any) {
    this.isLoading = true;
    const pdfService = new PdfService();
    let finalData: { date: string; data: any }[] = [];

    for (const element of dates) {
      // this.dateToAddInDaily = element;

      const dailyReportUpdates = await this.dailyReportService.getLastupdate(
        this.branch.id,
        Timestamp.fromDate(this.normalizeDate(element)),
        this.apiService,
      );

      const dailyReports = await this.dailyReportService.getData(
        this.selectedType.id,
        this.branch.id,
        element,
        element,
        dailyReportUpdates,
        this.apiService,
      );

      const date = this.dailyReportService.getDateKey(element);

      finalData.push({
        data: this.returnCombineDataWithReports(dailyReports),
        date: date,
      });
    }

    this.isReadDailyMode = true;
    // اطبع النتيجة للتأكد

    // إنشاء PDF واحد للشهر كله
    pdfService.exportMonthlyReportNotes(date, finalData, this.branch.data.name);

    /// Start save localy
    const key = 'exportedDailyDatesNotes';

    // 1. جلب القيمة الحالية من localStorage (كـ JSON array)
    const existing = JSON.parse(activityStorage.getItem(key) || '[]');

    // 2. التأكد من أنها مصفوفة
    if (!Array.isArray(existing)) {
      console.warn(`${key} is corrupted. Resetting.`);
      activityStorage.setItem(key, JSON.stringify([date]));
      return;
    }

    // 3. إضافة التاريخ فقط إذا لم يكن موجودًا
    if (!existing.includes(date)) {
      existing.push(date);
      activityStorage.setItem(key, JSON.stringify(existing));
    }
    ///
    this.isLoading = false;
    this.groupDatesByMonth();
  }

  isLastDayOfMonth(): boolean {
    // const testDate = new Date();
    // testDate.setDate(testDate.getDate() + 1); // أضف يوم واحد
    // return testDate.getDate() === 1; // إذا اليوم التالي هو أول يوم في الشهر، إذن اليوم هو آخر يوم
    return true;
  }

  returnCombineDataWithReports(dailyReports: any) {
    // 1. توليد البيانات الأساسية فقط (بدون حساب closeStock)
    let res = this.data.map((product: any) => {
      const report = dailyReports.find(
        (o: any) => o.productId === product.id && o.branchId === this.branch.id,
      );
      // const openingStock = this.openingStock.find((o: any) => o.productId === product.id && o.branchId === this.branch.id);

      var s: any = {
        dailyReportId: report?.id,
        productId: product.id,
        productName: product.name,
        productUnit: product.unit,
        parentProduct: product.parentProduct,
        openingStockQnt: report?.openingStockQnt ?? '',
        recieved: report?.recieved ?? '',
        add: report?.add ?? '',
        dailyExcessQuantity: report?.dailyExcessQuantity ?? 0,
        staffMeal: report?.staffMeal ?? '',
        transfer: report?.transfer ?? '',
        directTransfer: report?.directTransfer ?? '',
        dameged: report?.dameged ?? '',
        sales: report?.sales ?? '',
        closeStock: report?.closeStock ?? '',
      };
      if (report && report.note) {
        s.note = report.note;
      }

      return s;
    });

    // 2. دمج المنتجات الفرعية مع الرئيسية

    let productsHaveSubProducts: any[] = [];
    let idsToDelete: any[] = [];

    res.forEach((item: any, index1: number) => {
      if (item.parentProduct) {
        const parentProduct1 = res.find(
          (element: any) => element.productId == item.parentProduct,
        );

        if (parentProduct1) {
          const index = productsHaveSubProducts.findIndex(
            (d: any) => d.productId == item.parentProduct,
          );

          // استبعاد بعض الحقول من المنتج الفرعي
          const {
            openingStockId,
            openingStockQnt,
            recieved,
            transfer,
            closeStock,
            productName1,
            productUnit,
            ...filteredItem
          } = item;

          // استبعاد الحقول من المنتج الرئيسي
          const {
            add,
            dameged,
            parentProduct,
            sales,
            staffMeal,
            ...filteredParent
          } = parentProduct1;

          if (index != -1) {
            productsHaveSubProducts[index].products.push(filteredItem);
          } else {
            filteredParent.products = [filteredItem];
            productsHaveSubProducts.push(filteredParent);
          }

          idsToDelete.push(item.productId);
        }
      }
    });

    // إزالة العناصر الفرعية من القائمة الأصلية
    res = res
      .filter((item: any) => !idsToDelete.includes(item.productId))
      .concat(productsHaveSubProducts); // إضافة المجموعات الجديدة

    const groupedByProductId = new Map();

    res.forEach((item: any) => {
      const existing = groupedByProductId.get(item.productId);

      // إذا كان المنتج الحالي يحتوي على منتجات فرعية أو لم تتم إضافته بعد
      if (
        !existing ||
        (item.products?.length &&
          (!existing.products || existing.products.length === 0))
      ) {
        groupedByProductId.set(item.productId, item);
      }
    });

    // إعادة تعيين combinedData فقط إلى المنتجات المرغوبة
    res = Array.from(groupedByProductId.values());

    // 4. الآن نحسب closeStock بعد الدمج
    // res = res.map((item: any) => {
    //   const closeStock = this.calculateClosingStock(item, undefined, item.productUnit);
    //   return {
    //     ...item,
    //     closeStock
    //   };
    // });

    return res;
  }

  getOrdersDaily(dailyReports: any): any[][] {
    const data = this.data;

    const result: any[][] = [];

    // for (let i = 0; i < data.length; i++) {
    //   const product = data[i];
    //   const daily = dailyReports.find((item: any) =>
    //     item.productId === product.id
    //   );

    //   console.log("product.id", product.id);

    //   console.log("daily", daily);

    //   if (daily) {
    //     result.push([
    //       product.name,
    //       daily.openingStockQnt,
    //       daily.recieved,
    //       daily.add,
    //       daily.sales,
    //       daily.staffMeal,
    //       daily.transfer,
    //       daily.dameged,
    //       daily.closeStock
    //     ]);
    //   }
    // }

    dailyReports.forEach((item: any) => {
      if (item.products) {
        let products: any = [];
        item.products.forEach((element: any) => {
          products.push([
            element.productName,
            element.add,
            element.isSales ?? false,
            element.deductions,
            element.sales,
            element.staffMeal,
            element.dameged,
            element.canceled,
          ]);
        });
        result.push([
          item.productName,
          item.openingStockQnt,
          item.recieved,
          item.isSales ?? false,
          item.deductions,
          products,
          item.transfer,
          item.directTransfer,
          item.closeStock,
        ]);
      } else {
        result.push([
          item.productName,
          item.openingStockQnt,
          item.recieved,
          item.isSales ?? false,
          item.deductions,
          item.add,
          item.sales,
          item.staffMeal,
          item.transfer,
          item.directTransfer,
          item.dameged,
          item.canceled,
          item.closeStock,
        ]);
      }
    });
    return result;
  }

  // console.log('data', data);

  //   getOrderDaily2( productId: any): any {
  //   console.log("ordersss", this.branchOrders);

  //   return this.branchOrders.find((order: any) =>
  //     order.productId === productId
  //   );
  // }

  ///////Report Monthly
  reportMonthlyTypeId = 'WbAP06wLDRvZFTYUtkjU';

  allowableEdits: any;
  async getAllowableEdits(): Promise<void> {
    this.isLoading = true;
    try {
      const db = getFirestore();

      // Reference to the specific document
      const docRef = doc(db, 'settings', 'allowableEdits');
      const docSnap = await getDoc(docRef);
      if (docSnap.exists()) {
        const Data = docSnap.data();
        this.allowableEdits = Data['typeIds'];
        // You can assign the data to a component property here
        // this.settings = settingsData; // Assuming you have a settings property
      } else {
      }
    } catch (error) {
      console.error('Error fetching settings:', error);
      // You can handle the error here, like showing a user message
      // this.errorMessage = "Failed to load settings"; // Example error handling
    } finally {
      // this.isLoading = false
    }
  }
  isSelectedTypeAllowed(): boolean {
    if (!this.selectedPreOrder.hasOwnProperty('updatedFromUser')) {
      // الكود هنا سيعمل فقط إذا كان الحقل موجوداً فعلياً
      // console.log("NO EDITed");

      return true;
    }
    if (this.allowableEdits) {
      return this.allowableEdits.includes(this.selectedType.id);
    } else return false;
  }

  // isDisabledDropDown(): boolean {
  //   const changeStatus = this.isChangeStatus();
  //   const isActive = this.isOn;
  //   const isPreOrderStatusOne = this.selectedPreOrder.status === '1';
  //   const hasEmptyOrder = this.checkIfHasEmptyOrder();
  //   const isTypeAllowed = this.isSelectedTypeAllowed();

  //   // console.log('isChangeStatus():', changeStatus);
  //   // console.log('isOn:', isActive);
  //   // console.log('selectedPreOrder.status === "1":', isPreOrderStatusOne);
  //   // console.log('checkIfHasEmptyOrder():', hasEmptyOrder);
  //   // console.log('isSelectedTypeAllowed():', isTypeAllowed);
  //   if (isPreOrderStatusOne === true) {
  //     if (isActive === false) {
  //       return true
  //     }
  //     return false
  //   }
  //   else {
  //     if (changeStatus === true) {
  //       if (isTypeAllowed === true) {
  //         return false
  //       }
  //     }
  //     return true
  //   }
  //   ////

  //   // return (
  //   //   !changeStatus ||
  //   //   !isActive ||
  //   //   isPreOrderStatusOne ||
  //   //   hasEmptyOrder ||
  //   //   !isTypeAllowed
  //   // );
  // }

  // في ملف Component TS
  get isDropDownDisabled(): boolean {
    if (this.isAdmin) {
      return false;
    }
    // إذا كانت حالة الطلب المسبق 1، يتم التعطيل بناءً على isOn
    if (this.selectedPreOrder?.status == '1') {
      return this.isOn;
    }

    // غير ذلك: يفتح فقط إذا كان تغيير الحالة والنوع مسموحين
    return !(this.isChangeStatus() && this.isSelectedTypeAllowed());
  }

  get isFieldDisabled(): boolean {
    if (this.isAdmin) {
      return false;
    }
    // إذا كانت حالة الطلب المسبق 1، يتم التعطيل بناءً على isOn
    // if (this.selectedPreOrder?.status == '1') {
    // return this.isOn;
    // }
    return !this.isToAddMode;
    // return true

    // غير ذلك: يفتح فقط إذا كان تغيير الحالة والنوع مسموحين
    // return !(this.isChangeStatus() && this.isSelectedTypeAllowed());
  }

  async saveChangesDaily() {
    if (this.orderDailyToUpdate.length === 0) return;

    this.isLoading = true;

    const batch1 = writeBatch(this.apiService.db);

    const batch = writeBatch(this.apiService.db);

    try {
      const docRef2 = doc(
        this.apiService.db,
        collectionNames.dailyReportsUpdates,
        this.dailyReportUpdates.id,
      );
      batch.update(docRef2, withActivityId({ updatedAt: Timestamp.now() }));
      ////
      for (const element of this.orderDailyToUpdate) {
        this.settleNegativeClosingStock(element, element.products);
        // تحديث المنتجات الفرعية
        if (element.products) {
          for (const subProduct of element.products) {
            const { dailyReportId, productName, ...filtedSubProduct } =
              subProduct;

            const updatedSubProduct = {
              ...filtedSubProduct,
              updatedAt: Timestamp.now(),
            };

            if (dailyReportId) {
              const docRef = doc(
                this.apiService.db,
                collectionNames.dailyReports,
                dailyReportId,
              );
              batch1.update(docRef, withActivityId(updatedSubProduct));
            } else {
              const docRef = doc(
                collection(this.apiService.db, collectionNames.dailyReports),
              ); // توليد doc ID تلقائي
              batch1.set(
                docRef,
                withActivityId({
                  ...updatedSubProduct,
                  branchId: this.branch.id,
                  typeId: this.selectedType.id,
                  date: Timestamp.fromDate(this.dateToAddInDaily!),
                  createdAt: Timestamp.now(),
                }),
              );
            }
          }
        }

        if (element.parentProduct === undefined) {
          delete element.parentProduct;
        }

        // تحديث المنتج الرئيسي
        const {
          productUnit,
          dailyReportId,
          productName,
          products,
          ...filtedParentProduct
        } = element;

        const updatedParentProduct = {
          ...filtedParentProduct,
          updatedAt: Timestamp.now(),
        };

        const parentDocRef = doc(
          this.apiService.db,
          collectionNames.dailyReports,
          dailyReportId,
        );
        batch1.update(parentDocRef, withActivityId(updatedParentProduct));
      }

      // تحديث ملخص المنتجات (الرئيسية والفرعية معاً)
      // نجهز مصفوفة مسطحة لتمريرها للدالة
      let allItemsToSync: any[] = [];
      this.orderDailyToUpdate.forEach((element: any) => {
        allItemsToSync.push(
          element.products?.length
            ? {
                ...element,
                freeIncrease: element.products.reduce(
                  (sum: number, product: any) =>
                    sum + Number(product.freeIncrease || 0),
                  0,
                ),
              }
            : element,
        );
        if (element.products) {
          allItemsToSync.push(...element.products);
        }
      });

      await this.syncMonthlySummaries(
        batch1,
        allItemsToSync,
        this.dateToAddInDaily || new Date(),
      );

      // تحديث علامة آخر إدخال مع التحقق: لا نحدثها إلا إذا كان التاريخ الجديد أحدث من أو يساوي التاريخ المخزن
      try {
        const latestUpdateRef = doc(
          this.apiService.db,
          collectionNames.latestReportUpdate,
          `${this.branch.id}_${this.selectedType.id}`,
        );
        const latestUpdateSnap = await getDoc(latestUpdateRef);
        const firestoreTimestamp = Timestamp.fromDate(
          this.normalizeDate(this.dateToAddInDaily!),
        );

        if (latestUpdateSnap.exists()) {
          const existingData = latestUpdateSnap.data();
          const existingDate = existingData['updatedAt']
            ? existingData['updatedAt'].toDate()
            : new Date(0);
          const newDate = firestoreTimestamp.toDate();

          if (newDate >= existingDate) {
            batch1.set(
              latestUpdateRef,
              withActivityId({
                branchId: this.branch.id,
                typeId: this.selectedType.id,
                updatedAt: firestoreTimestamp,
              }),
              { merge: true },
            );
          }
        } else {
          batch1.set(
            latestUpdateRef,
            withActivityId({
              branchId: this.branch.id,
              typeId: this.selectedType.id,
              updatedAt: firestoreTimestamp,
            }),
            { merge: true },
          );
        }
      } catch (e) {
        console.error(
          'Error updating latestReportUpdate in saveChangesDaily:',
          e,
        );
      }

      await batch1.commit();

      for (const element of this.orderDailyToUpdate) {
        const nextReportDate = new Date(this.dateToAddInDaily!);
        nextReportDate.setDate(nextReportDate.getDate() + 1);
        const q1 = query(
          collection(this.apiService.db, collectionNames.dailyReports),
          where('branchId', '==', this.branch.id),
          where('productId', '==', element.productId),
          where('date', '>=', Timestamp.fromDate(this.dateToAddInDaily!)),
          where('date', '<', Timestamp.fromDate(nextReportDate)),
        );

        const snapshot1 = await getDocs(q1);
        const dailyReportsToUpdate = snapshot1.docs.map((doc) => {
          const data = doc.data();
          return {
            id: doc.id,
            date: data['date'],
            productId: data['productId'],
            openingStockQnt: data['openingStockQnt'],
            recieved: data['recieved'],
            add: data['add'],
            dailyExcessQuantity: data['dailyExcessQuantity'],
            sales: data['sales'],
            staffMeal: data['staffMeal'],
            transfer: data['transfer'],
            directTransfer: data['directTransfer'],
            canceled: data['canceled'],
            freeIncrease: data['freeIncrease'],
            dameged: data['dameged'],
            closeStock: data['closeStock'],
          };
        });

        var fcloseStock = 0;
        for (const item of dailyReportsToUpdate) {
          const docRef1 = doc(
            this.apiService.db,
            collectionNames.dailyReports,
            item.id,
          );

          const add = element.products
            ? element.products.reduce(
                (total: number, p: any) => total + Number(p.add || 0),
                0,
              )
            : Number(item.add || 0);

          const sales = element.products
            ? element.products.reduce(
                (total: number, p: any) => total + Number(p.sales || 0),
                0,
              )
            : Number(item.sales || 0);

          const staffMeal = element.products
            ? element.products.reduce(
                (total: number, p: any) => total + Number(p.staffMeal || 0),
                0,
              )
            : Number(item.staffMeal || 0);

          const dameged = element.products
            ? element.products.reduce(
                (total: number, p: any) => total + Number(p.dameged || 0),
                0,
              )
            : Number(item.dameged || 0);

          const freeIncrease = element.products
            ? element.products.reduce(
                (total: number, p: any) => total + Number(p.freeIncrease || 0),
                0,
              )
            : Number(item.freeIncrease || 0);

          const closeStock = Number(this.calculateClosingStock(
            element.products?.length ? { ...item, products: element.products } : item,
            undefined,
            Number(element.productUnit ?? 1),
          ));

          const updateData: any = {
            updatedAt: Timestamp.now(),
            closeStock,
            openingStockQnt: item.openingStockQnt,
          };

          if (!element.parentProduct) {
            updateData.sales = sales;
            updateData.staffMeal = staffMeal;
            updateData.dameged = dameged;
            updateData.add = add;
            updateData.freeIncrease = freeIncrease;
          }
          batch.update(docRef1, withActivityId(updateData));
          fcloseStock = closeStock;
        }

        if (element.openingStockId && element.openingStockId != -1) {
          const docRef3 = doc(
            this.apiService.db,
            collectionNames.openingStock,
            element.openingStockId,
          );
          batch.update(
            docRef3,
            withActivityId({
              openingStockQnt: fcloseStock,
              updatedAt: Timestamp.now(),
            }),
          );
        } else {
          await this.getOpeningStock();
          const openStock = this.openingStock.find(
            (o: any) => o.productId === element.productId,
          );
          const docRef3 = doc(
            this.apiService.db,
            collectionNames.openingStock,
            openStock.id,
          );
          batch.update(
            docRef3,
            withActivityId({
              openingStockQnt: fcloseStock,
              updatedAt: Timestamp.now(),
            }),
          );
        }
      }

      await batch.commit();
      alert('يعطيك العافية تم التحديث بنجاح');

      this.orderDailyToUpdate = [];
    } catch (error) {
      console.error('فشل في التحديث:', error);
    } finally {
      this.isLoading = false;
    }
  }

  // async saveChangesDaily() {
  //   if (this.orderDailyToUpdate.length == 0) {
  //     return
  //   }
  //   /////
  //   this.isLoading = true
  //   const batch = writeBatch(this.apiService.db);
  //   try {

  //     const docRef2 = doc(this.apiService.db, collectionNames.dailyReportsUpdates, this.dailyReportUpdates.id);
  //     batch.update(docRef2, {
  //       updatedAt: Timestamp.now(),
  //     });

  //     this.orderDailyToUpdate.forEach(async (element: any) => {
  //       if (element.products) {
  //         element.products.forEach(async (subProduct: any) => {
  //           console.log("subProducts", subProduct);

  //           const { dailyReportId, productName, ...filtedSubProduct } = subProduct

  //           console.log("filtedSubProduct", filtedSubProduct);

  //           const updatedSubProduct = {
  //             ...filtedSubProduct,
  //             updatedAt: Timestamp.now(),
  //           };

  //           const docRef = doc(this.apiService.db, collectionNames.dailyReports, subProduct.dailyReportId);
  //           batch.update(docRef, updatedSubProduct);
  //         });
  //       }

  //       const { productUnit, dailyReportId, productName, products, ...filtedParentProduct } = element

  //       console.log("ParentProduct", element);

  //       console.log("filtedParentProduct", filtedParentProduct);

  //       const updatedParentProduct = {
  //         ...filtedParentProduct,
  //         updatedAt: Timestamp.now(),
  //       };
  //       const docRef = doc(this.apiService.db, collectionNames.dailyReports, element.dailyReportId);
  //       batch.update(docRef, updatedParentProduct);

  //       const q1 = query(
  //         collection(this.apiService.db, collectionNames.dailyReports),
  //         where("branchId", "==", this.branch.id),
  //         where("productId", "==", element.productId),
  //         where("date", ">=", Timestamp.fromDate(this.dateToAddInDaily!)),
  //       );

  //       const snapshot1 = await getDocs(q1);
  //       const dailyReportsToUpdate = snapshot1.docs.map(doc => {
  //         const data = doc.data();

  //         return {
  //           id: doc.id,
  //           date: data["date"],
  //           productId: data["productId"],
  //           openingStockQnt: data["openingStockQnt"],
  //           recieved: data["recieved"],
  //           add: element.products ? data["add"] : undefined,
  //           sales: element.products ? data["sales"] : undefined,
  //           staffMeal: element.products ? data["staffMeal"] : undefined,
  //           transfer: data["transfer"],
  //           dameged: element.products ? data["dameged"] : undefined,
  //           closeStock: data["closeStock"]
  //         };
  //       });

  //       dailyReportsToUpdate.forEach((item: any, index: number) => {
  //         const docRef1 = doc(this.apiService.db, collectionNames.dailyReports, item.id);

  //         const add = item.products
  //           ? item.products.reduce((total: number, p: any) => total + Number(p.add || 0), 0)
  //           : Number(item.add || 0);

  //         const sales = item.products
  //           ? item.products.reduce((total: number, p: any) => total + Number(p.sales || 0), 0)
  //           : Number(item.sales || 0);

  //         const staffMeal = item.products
  //           ? item.products.reduce((total: number, p: any) => total + Number(p.staffMeal || 0), 0)
  //           : Number(item.staffMeal || 0);

  //         const dameged = item.products
  //           ? item.products.reduce((total: number, p: any) => total + Number(p.dameged || 0), 0)
  //           : Number(item.dameged || 0);

  //         const closeStock =
  //           Number(item.openingStockQnt || 0) +
  //           Number(item.recieved || 0) +
  //           add -
  //           sales -
  //           staffMeal -
  //           Number(item.transfer || 0) -
  //           dameged;

  //         console.log("total1", closeStock);

  //         // Build the update object with the fields you always want to update.
  //         const updateData: any = {
  //           updatedAt: Timestamp.now(),
  //           closeStock,
  //           openingStockQnt: item.openingStockQnt,
  //         };

  //         // Conditionally add the 'sales' field if item.parentProduct is falsy.
  //         // That is, if there's no parent product, then include sales.
  //         if (!item.parentProduct) {
  //           updateData.sales = sales;
  //           updateData.staffMeal = staffMeal;
  //           updateData.dameged = dameged;
  //           updateData.add = add;
  //         }

  //         // Use the constructed object in your batch update.
  //         batch.update(docRef1, updateData);

  //       });
  //     })
  //     await batch.commit()
  //     console.log('تم التحديث بنجاح');
  //   } catch (error) {

  //     console.error('فشل في التحديث:', error);

  //   } finally {
  //     this.isLoading = false;
  //   }

  // }

  // async saveDailyNote() {
  //   if (!this.selectedDateToAddObject) {
  //     return
  //   }

  //   try {
  //     this.isLoading = true;
  //     const batch = writeBatch(this.apiService.db);
  //     const docRef = doc(this.apiService.db, collectionNames.dailyReportsDates, this.selectedDateToAddObject.id);
  //     batch.update(docRef, {
  //       note: this.dialyNote,
  //       updatedAt: Timestamp.now()
  //     });

  //     await batch.commit();
  //     this.selectedDateToAddObject.note = this.dialyNote
  //     console.log("Doneee");

  //   } catch (error) {
  //     console.log(error);

  //   }
  //   this.isLoading = false
  // }
  ifEnabledNoteFiled() {
    // console.log("");

    // if (!Array.isArray(this.combinedData)) return false;

    return this.combinedData.some((item: any) => {
      if (item.products) {
        return item.products.some((subitem: any) => {
          const isAddNegative = Number(subitem?.add ?? 0) !== 0;
          const isTransferNonZero = Number(item.transfer) !== 0;
          const isRecieved = Number(item.recieved) !== 0;

          const isDamagedPositive = Number(subitem?.dameged ?? 0) > 0;
          const isFreeIncreasePositive = Number(subitem?.freeIncrease ?? 0) > 0;
          const isCanceledPositive = Number(subitem?.canceled ?? 0) > 0;

          return (
            isAddNegative ||
            isTransferNonZero ||
            isDamagedPositive ||
            isRecieved ||
            isFreeIncreasePositive ||
            isCanceledPositive
          );
        });
      } else {
        const isAddNegative = Number(item.add) !== 0;
        const isTransferNonZero = Number(item.transfer) !== 0;
        const isDamagedPositive = Number(item.dameged) > 0;
        const isRecieved = Number(item.recieved) !== 0;
        const isFreeIncreasePositive = Number(item.freeIncrease) > 0;
        const isCanceledPositive = Number(item.canceled) > 0;

        return (
          isAddNegative ||
          isTransferNonZero ||
          isDamagedPositive ||
          isRecieved ||
          isFreeIncreasePositive ||
          isCanceledPositive
        );
      }
    });
  }

  ifHaveNegativeValue() {
    return this.combinedData.some((item: any) => {
      if (Array.isArray(item.products) && item.products.length > 0) {
        return item.products.some((subitem: any) => {
          const isAddNegative = Number(item?.recieved ?? 0) < 0;
          const isTransferNegative = Number(subitem?.staffMeal ?? 0) < 0;
          const isDamagedNegative = Number(subitem?.dameged ?? 0) < 0;

          return isAddNegative || isTransferNegative || isDamagedNegative;
        });
      } else {
        const isAddNegative = Number(item?.recieved ?? 0) < 0;
        const isTransferNegative = Number(item?.staffMeal ?? 0) < 0;
        const isDamagedNegative = Number(item?.dameged ?? 0) < 0;

        return isAddNegative || isTransferNegative || isDamagedNegative;
      }
    });
  }
  /**
   * Checks required sales entries only when the branch can see that column.
   * 1. Skip the requirement for a hidden sales column.
   * 2. Otherwise validate each parent or child value as before.
   */
  ifSalesCompleted(): boolean {
    // STEP 1: A hidden sales input cannot be completed by the branch.
    if (this.isDailyColumnHidden('sales')) return true;
    // STEP 2: Keep the existing parent and child sales checks.
    return this.combinedData.every((item: any) => {
      if (item.products && item.products.length > 0) {
        // تحقق من أن كل منتج فرعي لديه قيمة رقمية في حقل sales
        return item.products.every((subitem: any) => {
          return (
            subitem?.sales !== null &&
            subitem?.sales !== undefined &&
            subitem?.sales !== '' &&
            !isNaN(Number(subitem.sales))
          );
        });
      } else {
        // تحقق من المنتج الرئيسي إذا لم يكن لديه منتجات فرعية
        return (
          item?.sales !== null &&
          item?.sales !== undefined &&
          item?.sales !== '' &&
          !isNaN(Number(item.sales))
        );
      }
    });
  }

  handleDilogReson: any = null;
  showReasonDialog = false;
  pendingItem: any;

  handleReasonConfirm(reason: string) {
    if (reason === null || reason.length == 0) {
      // this.combinedData[i][field] = ""
      // تم الإلغاء من قبل المستخدم

      return;
    }

    if (this.handleDilogReson.subProduct) {
      this.combinedData[this.handleDilogReson.i].products[
        this.handleDilogReson.subProduct.i
      ].note = reason;
    } else {
      this.combinedData[this.handleDilogReson.i].note = reason;
    }

    this.handleDilogReson = null;

    this.showReasonDialog = false;
  }

  handleReasonCancel() {
    this.combinedData[this.handleDilogReson.i][this.handleDilogReson.field] =
      '';
    this.combinedData[this.handleDilogReson.i].note = '';

    this.handleDilogReson = null;
    this.showReasonDialog = false;
  }

  // isDisabledDailyField() {
  //   // isReadDailyMode === true && isAdmin==false
  //   if (this.isAdmin == false) {
  //     if (day is sunday ) {
  //       return true
  //     }
  //     if (this.isReadDailyMode == false) {
  //       return false;
  //     }

  //     if (this.allowableEdits.includes('5')) {
  //       return false;
  //     }
  //     return true;
  //   } else {

  //     return false;
  //   }
  // }

  isSundy() {
    if (this.isAdmin) {
      return true;
    }

    const today = new Date();
    // إذا كان اليوم أحد → معطّل
    return today.getDay() === 0; // 0 = Sunday
  }
  isDisabledDailyField(): boolean {
    // إذا كان أدمن → الحقل دائمًا مفعّل
    if (this.isAdmin) {
      return false;
    }

    // إذا لم يكن وضع القراءة اليومية
    if (this.isReadDailyMode == false) {
      return false;
    }

    // إذا مسموح بالتعديل
    if (this.allowableEdits?.includes('5')) {
      return false;
    }

    // غير ذلك → معطّل
    return true;
  }

  onCashToggle(i: number, item: any) {
    // لما يلغي التفعيل نصفر القيمة
    if (!this.combinedData[i].isCashEnabled) {
      this.combinedData[i].cashValue = null;
      this.combinedData[i].isCashEnabled = false;
    }
    this.markDraftFieldChanged(item, 'isCashEnabled');
    this.addToOrdersToUpdate(item);
  }

  onCashInput(i: number, item: any) {
    console.log('item::: ' + JSON.stringify(item));
    this.markDraftFieldChanged(item, 'cashValue');
    this.addToOrdersToUpdate(item);
    const value = this.combinedData[i].cashValue;

    // تحقق أساسي
    if (value === null || value === '' || value <= 0) {
      return;
    }

    // تقدر تضيف تحقق إضافي هنا إذا تحتاج
  }

  async changeBranchReceiptStatus(select: HTMLSelectElement): Promise<void> {
    const order = this.selectedPreOrder;
    const oldStatus = String(order?.status ?? '0');
    const status = select.value;

    if (
      !['0', '1'].includes(status) ||
      !order?.id ||
      !this.branch?.id ||
      !this.orderUpdates?.id ||
      this.isToAddMode
    ) {
      select.value = oldStatus;
      return;
    }

    this.isLoading = true;

    try {
      const user = await this.authService.getCurrentUser();
      if (!user || !this.authService.isAdmin(user)) {
        throw new Error('Administrator access required');
      }

      const orderRef = doc(
        this.apiService.db,
        collectionNames.orders,
        order.id,
      );
      const snapshot = await getDocFromServer(orderRef);

      if (
        !snapshot.exists() ||
        snapshot.data()['branchId'] !== this.branch.id ||
        snapshot.data()['typeId'] !== this.selectedType.id
      ) {
        throw new Error(
          'The selected order does not belong to this branch and type',
        );
      }

      const batch = writeBatch(this.apiService.db);
      batch.update(orderRef, withActivityId({ status }));
      batch.update(
        doc(this.apiService.db, 'orderUpdates', this.orderUpdates.id),
        withActivityId({ updatedAt: serverTimestamp() }),
      );

      await batch.commit();

      order.status = status;
      const item = this.preOrders.find((o: any) => o.id === order.id);
      if (item) item.status = status;
    } catch (error) {
      select.value = oldStatus;
      console.error('فشل تغيير حالة الاستلام:', error);
      alert('تعذر حفظ حالة استلام التاريخ');
    } finally {
      this.isLoading = false;
    }
  }
}
