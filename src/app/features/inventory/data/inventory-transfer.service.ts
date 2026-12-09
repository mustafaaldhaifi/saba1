import { Injectable } from '@angular/core';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { collection, doc, getDocFromServer, getDocs, onSnapshot, query, Timestamp, where } from '../../../core/scoped-firestore';
import { currentActivityId } from '../../../core/activity-storage';
import { FirebaseAppService } from '../../../core/firebase/firebase-app.service';

export type TransferKind = 'returnable' | 'nonReturnable';
export interface TransferDraft {
  productId: string;
  productName: string;
  quantity: number;
  destinationBranchId: string;
  destinationBranchName: string;
  transferKind: TransferKind;
  returnOfTransferId?: string;
}

export interface InventoryTransfer extends TransferDraft {
  id: string;
  sourceBranchId: string;
  sourceBranchName: string;
  businessDate: string;
  status: 'pending' | 'accepted' | 'rejected' | 'expired';
  expiresAt: Timestamp;
  createdAt?: Timestamp;
  returnedQuantity?: number;
  returnOfTransferId?: string;
}

export function transferDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function transferExpiry(day: string): Timestamp {
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return Timestamp.fromDate(new Date(`${next}T00:00:00+03:00`));
}

export function transferDayId(branchId: string, day: string): string {
  return `${currentActivityId()}_${branchId}_5_${day}`;
}

@Injectable({ providedIn: 'root' })
export class InventoryTransferService {
  constructor(private readonly firebase: FirebaseAppService) {}

  async branches(excludeId: string): Promise<{ id: string; name: string }[]> {
    const snapshot = await getDocs(collection(this.firebase.db, 'branches'));
    return snapshot.docs.filter(item => item.id !== excludeId && item.data()['status'] !== 'archived')
      .map(item => ({ id: item.id, name: String(item.data()['name'] || item.id) }));
  }

  async day(branchId: string, date: string): Promise<Record<string, any>> {
    const snapshot = await getDocFromServer(doc(this.firebase.db, 'inventoryTransferDays', transferDayId(branchId, date)));
    return snapshot.data() ?? {};
  }

  watchIncoming(branchId: string, next: (transfers: InventoryTransfer[]) => void, error: (error: Error) => void): () => void {
    return onSnapshot(query(collection(this.firebase.db, 'inventoryTransfers'),
      where('destinationBranchId', '==', branchId)), snapshot => {
      next(snapshot.docs.map(item => ({ id: item.id, ...item.data() } as InventoryTransfer))
        .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0)));
    }, error);
  }

  watchOutgoing(branchId: string, next: (transfers: InventoryTransfer[]) => void, error: (error: Error) => void): () => void {
    return onSnapshot(query(collection(this.firebase.db, 'inventoryTransfers'),
      where('sourceBranchId', '==', branchId)), snapshot => {
      next(snapshot.docs.map(item => ({ id: item.id, ...item.data() } as InventoryTransfer))
        .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0)).slice(0, 20));
    }, error);
  }

  async decide(id: string, branchId: string, accept: boolean): Promise<void> {
    const callable = httpsCallable(getFunctions(this.firebase.app, 'asia-east1'), 'decideInventoryTransfer');
    await callable({ id, branchId, activityId: currentActivityId(), accept });
  }
}
