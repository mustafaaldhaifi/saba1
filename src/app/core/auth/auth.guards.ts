import { inject, isDevMode } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { activityPath } from '../activity-context';

export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.isBrowser) return true;
  try {
    return await auth.getCurrentUser() ? true : router.parseUrl(activityPath('login', state.url));
  } catch { return router.parseUrl(activityPath('login', state.url)); }
};

export const adminGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.isBrowser) return true;
  try {
    const user = await auth.getCurrentUser();
    if (!user) return router.parseUrl(activityPath('login', state.url));
    return auth.isAdmin(user) ? true : router.parseUrl(activityPath('branch', state.url));
  } catch { return router.parseUrl(activityPath('login', state.url)); }
};

export const guestGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.isBrowser) return true;
  try {
    const user = await auth.getCurrentUser();
    return user ? router.parseUrl(auth.homeRoute(user, state.url)) : true;
  } catch { return true; }
};

/** Documentation is open locally and admin-only in production. */
export const documentationGuard: CanActivateFn = (route, state) =>
  isDevMode() ? true : adminGuard(route, state);
