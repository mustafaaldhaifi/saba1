import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DEFAULT_ACTIVITY_ID } from './activity-context';

@Component({
  selector: 'app-activity-status',
  standalone: true,
  imports: [RouterLink],
  template: `
    <main style="min-height: 100vh; display: grid; place-content: center; text-align: center; padding: 2rem;">
      <h1>{{ unavailable ? 'تعذر التحقق من النشاط' : 'الصفحة غير موجودة' }}</h1>
      <p>{{ unavailable ? 'تحقق من الاتصال ثم أعد تحميل الصفحة.' : 'تأكد من رابط النشاط وحاول مرة أخرى.' }}</p>
      <a [routerLink]="home">العودة للرئيسية</a>
    </main>
  `
})
export class ActivityStatusComponent {
  readonly unavailable = inject(ActivatedRoute).snapshot.data['unavailable'] === true;
  readonly home = `/${DEFAULT_ACTIVITY_ID}/login`;
}
