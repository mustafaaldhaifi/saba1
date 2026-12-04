import { Routes } from '@angular/router';
import { LoginComponent } from './login/login.component';
import { BranchComponent } from './branch/branch.component';
import { DashboardComponent } from './dashboard/dashboard.component';
import { adminGuard, authGuard, documentationGuard, guestGuard } from './core/auth/auth.guards';
import { branchSurveyAccessGuard, mandatorySurveyGuard } from './features/surveys/guards/mandatory-survey.guard';
import { DEFAULT_ACTIVITY_ID } from './core/activity-context';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: `${DEFAULT_ACTIVITY_ID}/login` },
  { path: 'login', redirectTo: `${DEFAULT_ACTIVITY_ID}/login` },
  { path: 'dashboard', redirectTo: `${DEFAULT_ACTIVITY_ID}/dashboard` },
  { path: 'branch', redirectTo: `${DEFAULT_ACTIVITY_ID}/branch` },
  { path: 'branch/surveys', redirectTo: `${DEFAULT_ACTIVITY_ID}/branch/surveys` },
  { path: ':activityId/login', component: LoginComponent, canActivate: [guestGuard] },
  { path: ':activityId/dashboard', component: DashboardComponent, canActivate: [adminGuard] },
  { path: ':activityId/branch/surveys', loadComponent: () => import('./features/surveys/pages/branch-surveys/branch-surveys.component').then(m => m.BranchSurveysComponent), canActivate: [authGuard, branchSurveyAccessGuard] },
  { path: ':activityId/branch', component: BranchComponent, canActivate: [authGuard, mandatorySurveyGuard] },
  {
    path: 'documentation', canActivate: [documentationGuard],
    loadComponent: () => import('./documentation/documentation.component')
      .then(module => module.DocumentationComponent)
  },
  { path: '**', redirectTo: `${DEFAULT_ACTIVITY_ID}/login` }
];
