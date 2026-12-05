import { isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { doc, getDocFromServer } from 'firebase/firestore';
import { FirebaseAppService } from './firebase/firebase-app.service';

export const activityExistsGuard: CanActivateFn = async (route) => {
  // Firestore validation takes place in the browser before child auth guards run.
  if (!isPlatformBrowser(inject(PLATFORM_ID))) return true;
  const router = inject(Router);
  const database = inject(FirebaseAppService).db;
  const activityId = route.paramMap.get('activityId');
  if (!activityId || !/^[a-zA-Z0-9_-]+$/.test(activityId)) return router.parseUrl('/404');
  try {
    const activity = await getDocFromServer(doc(database, 'activities', activityId));
    return activity.exists() ? true : router.parseUrl('/404');
  } catch (error) {
    console.error('Unable to verify activity:', error);
    return router.parseUrl('/activity-unavailable');
  }
};
