import { Component, EventEmitter, Input, Output } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * Presentation-only toolbar for the administrator dashboard.
 * It emits user intent and does not access Firestore, storage, or authentication.
 */
@Component({
  selector: 'app-dashboard-toolbar',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './dashboard-toolbar.component.html',
  styleUrl: './dashboard-toolbar.component.css'
})
export class DashboardToolbarComponent {
  passwordDialogOpen = false;
  activitiesUnlocked = false;
  passwordError = false;
  @Input({ required: true }) version = '';
  @Input() activities: { id: string; name: string }[] = [];
  @Input() currentActivityId = '';
  @Input() activitiesError = false;
  get currentActivityListed(): boolean {
    return this.activities.some(activity => activity.id === this.currentActivityId);
  }
  get currentActivityName(): string {
    const current = this.activities.find(activity => activity.id === this.currentActivityId);
    return current ? `${current.name} (${current.id})` : this.currentActivityId;
  }
  @Output() readonly activitySelected = new EventEmitter<string>();
  @Output() readonly logoutRequested = new EventEmitter<void>();
  @Output() readonly resetRequested = new EventEmitter<void>();

  openActivityDialog(): void {
    this.passwordDialogOpen = true;
    this.passwordError = false;
  }

  selectActivity(id: string): void {
    if (this.activitiesUnlocked && id !== this.currentActivityId && this.activities.some(activity => activity.id === id)) {
      this.activitySelected.emit(id);
    }
  }

  confirmActivity(event: Event, password: string): void {
    event.preventDefault();
    if (password !== '654321') {
      this.passwordError = true;
      return;
    }
    this.activitiesUnlocked = true;
    this.cancelActivity();
  }

  cancelActivity(): void {
    this.passwordDialogOpen = false;
    this.passwordError = false;
  }
}
