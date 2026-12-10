import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';

/** Export status and grouped dates for a daily-report period. */
export interface BranchDailyReportGroup {
  fullyFilled: boolean;
  hasBeenExported: boolean;
  hasBeenExportedNotes: boolean;
  dates: string[];
}

/**
 * Daily-report controls for a branch.
 *
 * This component renders controls only. All exports, persistence, and date
 * loading are emitted back to the branch page so existing business behavior is
 * preserved while the daily table is refactored separately.
 */
@Component({
  selector: 'app-branch-daily-toolbar',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './branch-daily-toolbar.component.html'
})
export class BranchDailyToolbarComponent {
  dateOptions: Date[] = [];
  @Input() set dates(values: unknown[] | null | undefined) {
    this.dateOptions = (values ?? []).map(value => this.asDate(value))
      .filter((value): value is Date => value !== null);
  }
  @Input() selectedDate: Date | undefined;
  @Input() branchName = '';
  @Input() reportGroups: Record<string, BranchDailyReportGroup> = {};
  @Input() hasDailyReports = false;
  @Input() hasUnsavedChanges = false;

  @Output() readonly dateChanged = new EventEmitter<Date>();
  @Output() readonly exportAllRequested = new EventEmitter<BranchDailyReportGroupEvent>();
  @Output() readonly exportAllNotesRequested = new EventEmitter<BranchDailyReportGroupEvent>();
  @Output() readonly exportCurrentRequested = new EventEmitter<void>();
  @Output() readonly saveChangesRequested = new EventEmitter<void>();

  readonly compareDates = (left: Date | undefined, right: Date | undefined): boolean =>
    left instanceof Date && right instanceof Date &&
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() && left.getDate() === right.getDate();

  private asDate(value: unknown): Date | null {
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    if (typeof value === 'string') {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    if (!value || typeof value !== 'object') return null;
    const record = value as { date?: unknown; businessDate?: unknown; toDate?: () => Date };
    if (typeof record.toDate === 'function') return this.asDate(record.toDate());
    return this.asDate(record.date ?? record.businessDate);
  }
}

export interface BranchDailyReportGroupEvent {
  key: string;
  dates: string[];
}
