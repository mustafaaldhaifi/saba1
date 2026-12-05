import { Injectable } from '@angular/core';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { FirebaseAppService } from '../firebase/firebase-app.service';

@Injectable({ providedIn: 'root' })
export class LoginAccountsService {
  constructor(private readonly firebase: FirebaseAppService) {}

  async getAccountNames(activityId: string): Promise<string[]> {
    return (await this.getAccounts(activityId)).map(account => account.name);
  }

  async getAccounts(activityId: string): Promise<{ name: string; email: string }[]> {
    // New accounts use an immutable login key; older records use their branch name.
    const branches = collection(this.firebase.db, 'branches');
    const snapshots = await Promise.all([
      getDocs(query(branches, where('activityId', '==', activityId))),
      getDocs(query(branches, where('activityId', 'array-contains', activityId))),
      getDocs(query(branches, where('activityIds', 'array-contains', activityId))),
    ]);
    const matched = new Map(snapshots.flatMap(snapshot => snapshot.docs).map(doc => [doc.id, doc]));
    const accounts = [...matched.values()].filter(doc => doc.data()['status'] !== 'archived')
      .map(doc => ({
        name: doc.data()['loginName'] || doc.data()['name'],
        email: doc.data()['accountEmail']
      }))
      .filter(account => typeof account.name === 'string' && !!account.name.trim())
      .map(account => ({ name: account.name as string,
        email: typeof account.email === 'string' && account.email.trim()
          ? account.email : `${account.name}@saba321.com` }));
    return [...new Map([...accounts, { name: 'Admin', email: 'Admin@saba321.com' }]
      .map(account => [account.name, account])).values()];
  }
}
