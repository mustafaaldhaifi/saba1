import { Injectable } from '@angular/core';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { FirebaseAppService } from '../firebase/firebase-app.service';

@Injectable({ providedIn: 'root' })
export class LoginAccountsService {
  constructor(private readonly firebase: FirebaseAppService) {}

  async getAccountNames(activityId: string): Promise<string[]> {
    // New accounts use an immutable login key; older records use their branch name.
    const branches = collection(this.firebase.db, 'branches');
    const snapshots = await Promise.all([
      getDocs(query(branches, where('activityId', '==', activityId))),
      getDocs(query(branches, where('activityId', 'array-contains', activityId))),
      getDocs(query(branches, where('activityIds', 'array-contains', activityId))),
    ]);
    const matched = new Map(snapshots.flatMap(snapshot => snapshot.docs).map(doc => [doc.id, doc]));
    const names = [...matched.values()].filter(doc => doc.data()['status'] !== 'archived')
      .map(doc => doc.data()['loginName'] || doc.data()['name'])
      .filter((name): name is string => typeof name === 'string' && !!name.trim());
    return [...new Set([...names, 'Admin'])];
  }
}
