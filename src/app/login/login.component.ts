import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../core/auth/auth.service';
import { LoginAccountsService } from '../core/auth/login-accounts.service';
import { authErrorMessage } from '../core/auth/auth-errors';
import { activityIdFromPath, activityPath } from '../core/activity-context';

@Component({
  selector: 'app-login', standalone: true, imports: [CommonModule, FormsModule],
  templateUrl: './login.component.html', styleUrl: './login.component.css'
})
export class LoginComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private accountRequest = 0;
  selectedOption = '';
  options: string[] = [];
  accountEmails: Record<string, string> = {};
  password = '';
  rememberMe = true;
  isLoading = false;
  isSubmitting = false;
  errorMessage = '';
  accountsError = '';

  constructor(
    private readonly auth: AuthService,
    private readonly accounts: LoginAccountsService,
    private readonly router: Router,
    private readonly route: ActivatedRoute
  ) {}

  ngOnInit(): void {
    if (!this.auth.isBrowser) return;
    this.route.parent?.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.options = [];
      this.selectedOption = this.auth.getRememberedAccount();
      void this.loadAccounts(true);
    });
  }

  async loadAccounts(force = false): Promise<void> {
    if (this.isLoading && !force) return;
    const request = ++this.accountRequest;
    this.isLoading = true;
    this.accountsError = '';
    try {
      const activityId = this.route.parent?.snapshot.paramMap.get('activityId')
        ?? activityIdFromPath(this.router.url);
      const accounts = await this.accounts.getAccounts(activityId);
      if (request !== this.accountRequest) return;
      this.options = accounts.map(account => account.name);
      this.accountEmails = Object.fromEntries(accounts.map(account => [account.name, account.email]));
      if (!this.options.includes(this.selectedOption)) this.selectedOption = '';
    } catch {
      if (request === this.accountRequest) this.accountsError = 'تعذر تحميل الحسابات. تحقق من الاتصال ثم أعد المحاولة.';
    } finally {
      if (request === this.accountRequest) this.isLoading = false;
    }
  }

  async login(): Promise<void> {
    if (this.isSubmitting || this.isLoading) return;
    this.errorMessage = '';
    if (!this.options.includes(this.selectedOption) || !this.password) {
      this.errorMessage = 'اختر الحساب وأدخل كلمة المرور.';
      return;
    }
    this.isSubmitting = true;
    try {
      const user = await this.auth.login(this.selectedOption, this.password, this.rememberMe,
        this.accountEmails[this.selectedOption]);
      await this.router.navigateByUrl(activityPath(this.auth.isAdmin(user) ? 'dashboard' : 'branch', window.location.pathname));
      this.password = '';
    } catch (error) {
      this.errorMessage = authErrorMessage(error);
    } finally { this.isSubmitting = false; }
  }
}
