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
  @Input({ required: true }) version = '';
  @Input() activities: { id: string; name: string }[] = [];
  @Input() currentActivityId = '';
  @Input() activitiesError = false;
  get currentActivityListed(): boolean {
    return this.activities.some(activity => activity.id === this.currentActivityId);
  }
  @Output() readonly activitySelected = new EventEmitter<string>();
  @Output() readonly logoutRequested = new EventEmitter<void>();
  @Output() readonly resetRequested = new EventEmitter<void>();
}
