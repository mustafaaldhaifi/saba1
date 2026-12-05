import { isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';
import { CanMatchFn } from '@angular/router';
import { doc, getDocFromServer } from 'firebase/firestore';
import { FirebaseAppService } from './firebase/firebase-app.service';

export const activityExistsGuard: CanMatchFn = async (_route, segments) => {
  // Firestore validation takes place in the browser before child auth guards run.
  if (!isPlatformBrowser(inject(PLATFORM_ID))) return true;
  const database = inject(FirebaseAppService).db;
  const activityId = segments[0]?.path;
  if (!activityId || !/^[a-zA-Z0-9_-]+$/.test(activityId)) return false;
  try {
    const activity = await getDocFromServer(doc(database, 'activities', activityId));
    return activity.exists();
  } catch (error) {
    console.error('Unable to verify activity:', error);
    return false;
  }
};
