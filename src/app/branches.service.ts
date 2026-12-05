import { activityStorage, currentActivityId } from './core/activity-storage';
import { withActivityId } from './core/activity-context';
import { Injectable } from '@angular/core';
import { collection, doc, Firestore, getDocs, orderBy, query, setDoc, Timestamp, where } from './core/scoped-firestore';
import { ApiService } from './api.service';

@Injectable({
  providedIn: 'root'
})
export class BranchesService {

  private name = 'branches';
  private branchesInfo: any[] = [];
  private cacheActivityId = '';

  constructor() {
    if (typeof window !== 'undefined') this.ensureActivity();
  }

  private ensureActivity(): void {
    const activityId = currentActivityId();
    if (activityId === this.cacheActivityId) return;
    this.cacheActivityId = activityId;
    try {
      const stored = activityStorage.getItem(this.name);
      const parsed: unknown = stored ? JSON.parse(stored) : [];
      this.branchesInfo = Array.isArray(parsed) ? parsed : [];
    } catch { this.branchesInfo = []; }
  }

  private saveToLocal(data: any[]) {
    this.ensureActivity();
    this.branchesInfo = data;
    activityStorage.setItem(this.name, JSON.stringify(data));
  }

  getBranchesFromLocal(city: string) {
    this.ensureActivity();
    return this.branchesInfo.find((item: any) => item.city === city);
  }


  compareDate(latestUpdate: Date, fetchedAt: Date): boolean {
    try {
      const fetchedDate = fetchedAt instanceof Date ? fetchedAt : new Date(fetchedAt);
      return latestUpdate.getTime() > fetchedDate.getTime();
    } catch (error) {
      console.error("Error Compare branches Dates:", error);
      return false;
    }
  }



  addBranchesToLocal(branches: any, city: string) {
    this.ensureActivity();
    this.branchesInfo.push({ city, branches });
    this.saveToLocal(this.branchesInfo);
  }

  updateBranchesInLocal(branches: any, city: string) {
    this.ensureActivity();
    const index = this.branchesInfo.findIndex(
      (item: any) => item.city === city
    );

    const now = new Date();

    if (index !== -1) {
      this.branchesInfo[index].branches = branches;
      this.branchesInfo[index].fetchedAt = now;
    } else {
      this.branchesInfo.push({
        city,
        branches,
        fetchedAt: now
      });
    }

    this.saveToLocal(this.branchesInfo);
  }

  async getLastupdate(city: string, apiService: ApiService): Promise<{ id: string, updatedAt: Date } | false> {
    const constraints = [
      where("city", "==", city)
    ];

    const snapshot = await apiService.getData("branchUpdates", constraints);

    if (snapshot.empty) {
      const docRef = doc(collection(apiService.db, "branchUpdates"));

      const now = Timestamp.now();
      await setDoc(docRef, withActivityId({
        city,
        updatedAt: now,
      }));

      return {
        id: docRef.id,
        updatedAt: now.toDate(),
      };
    }

    // Get the most recent updatedAt and its document ID
    const sorted = snapshot.docs
      .map(doc => {
        const ts = doc.data()['updatedAt'];
        const updatedAt = ts instanceof Date ? ts : ts.toDate();
        return { id: doc.id, updatedAt };
      })
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    return sorted[0]; // { id, updatedAt }
  }

  /**
   * Loads current active branches for a city after administrative changes.
   * 1. Read the latest list from Firestore without relying on an old cache marker.
   * 2. Exclude archived branches and refresh the local list.
   */
  async getBranches(city: string, _branchUpdates: any, apiService: ApiService): Promise<any[]> {
    // STEP 1: Branch management does not update the legacy city marker.
    const snapshot = await getDocs(query(collection(apiService.db, 'branches'), where('city', '==', city)));
    // STEP 2: Keep archived IDs for history but remove them from current selectors.
    const branches = snapshot.docs.filter(item => item.data()['status'] !== 'archived').map(item => ({
      id: item.id, name: item.data()['name'], city: item.data()['city'],
      order: item.data()['order'] ?? 1,
    }));
    this.updateBranchesInLocal(branches, city);
    return branches;
  }

}
