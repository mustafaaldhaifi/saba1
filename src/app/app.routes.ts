import { Routes } from '@angular/router';
import { LoginComponent } from './login/login.component';
import { BranchComponent } from './branch/branch.component';
import { DashboardComponent } from './dashboard/dashboard.component';
import { adminGuard, authGuard, documentationGuard, guestGuard } from './core/auth/auth.guards';
import { branchSurveyAccessGuard, mandatorySurveyGuard } from './features/surveys/guards/mandatory-survey.guard';
import { DEFAULT_ACTIVITY_ID } from './core/activity-context';
import { activityExistsGuard } from './core/activity-exists.guard';
import { ActivityStatusComponent } from './core/activity-status.component';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: `${DEFAULT_ACTIVITY_ID}/login` },
  { path: 'login', redirectTo: `${DEFAULT_ACTIVITY_ID}/login` },
  { path: 'dashboard', redirectTo: `${DEFAULT_ACTIVITY_ID}/dashboard` },
  { path: 'branch', redirectTo: `${DEFAULT_ACTIVITY_ID}/branch` },
  { path: 'branch/surveys', redirectTo: `${DEFAULT_ACTIVITY_ID}/branch/surveys` },
  { path: '404', component: ActivityStatusComponent },
  { path: 'activity-unavailable', component: ActivityStatusComponent, data: { unavailable: true } },
  {
    path: 'documentation', canActivate: [documentationGuard],
    loadComponent: () => import('./documentation/documentation.component')
      .then(module => module.DocumentationComponent)
  },
  {
    path: ':activityId', canActivate: [activityExistsGuard], children: [
      { path: 'login', component: LoginComponent, canActivate: [guestGuard] },
      { path: 'dashboard', component: DashboardComponent, canActivate: [adminGuard] },
      { path: 'branch/surveys', loadComponent: () => import('./features/surveys/pages/branch-surveys/branch-surveys.component').then(m => m.BranchSurveysComponent), canActivate: [authGuard, branchSurveyAccessGuard] },
      { path: 'branch', component: BranchComponent, canActivate: [authGuard, mandatorySurveyGuard] },
    ]
  },
  { path: '**', component: ActivityStatusComponent }
];
