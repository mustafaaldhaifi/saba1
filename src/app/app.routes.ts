import { Routes } from '@angular/router';
import { LoginComponent } from './login/login.component';
import { BranchComponent } from './branch/branch.component';
import { DashboardComponent } from './dashboard/dashboard.component';
import { adminGuard, authGuard, documentationGuard, guestGuard } from './core/auth/auth.guards';
import { branchSurveyAccessGuard, mandatorySurveyGuard } from './features/surveys/guards/mandatory-survey.guard';
import { activityExistsGuard } from './core/activity-exists.guard';
import { ActivityStatusComponent } from './core/activity-status.component';

export const routes: Routes = [
  { path: '', pathMatch: 'full', component: ActivityStatusComponent },
  { path: '404', component: ActivityStatusComponent },
  { path: 'activity-unavailable', component: ActivityStatusComponent, data: { unavailable: true } },
  {
    path: ':activityId', canMatch: [activityExistsGuard], children: [
      { path: 'documentation', canActivate: [documentationGuard],
        loadComponent: () => import('./documentation/documentation.component')
          .then(module => module.DocumentationComponent) },
      { path: 'login', component: LoginComponent, canActivate: [guestGuard] },
      { path: 'dashboard', component: DashboardComponent, canActivate: [adminGuard] },
      { path: 'branch/surveys', loadComponent: () => import('./features/surveys/pages/branch-surveys/branch-surveys.component').then(m => m.BranchSurveysComponent), canActivate: [authGuard, branchSurveyAccessGuard] },
      { path: 'branch', component: BranchComponent, canActivate: [authGuard, mandatorySurveyGuard] },
      { path: '', pathMatch: 'full', component: ActivityStatusComponent },
      { path: '**', component: ActivityStatusComponent },
    ]
  },
  { path: '**', component: ActivityStatusComponent }
];
