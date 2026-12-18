import { Injectable } from '@angular/core';
import { getAuth } from 'firebase/auth';
import { collection, deleteField, doc, getDocFromServer, getDocs, increment, onSnapshot, query, runTransaction, serverTimestamp, Timestamp, where } from '../../../core/scoped-firestore';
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
  addProductId?: string;
}

export interface InventoryTransfer extends TransferDraft {
  id: string;
  sourceBranchId: string;
  sourceBranchName: string;
  businessDate: string;
  status: 'pending' | 'accepted' | 'rejected' | 'expired';
  expiresAt: Timestamp;
  createdAt?: Timestamp;
  respondedAt?: Timestamp;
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

function riyadhDay(): string {
  return new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
}

function reportDay(data: Record<string, any>): string {
  if (typeof data['businessDate'] === 'string') return data['businessDate'];
  const value = data['date'];
  return value?.toDate?.() ? new Date(value.toDate().getTime() + 3 * 3600000).toISOString().slice(0, 10) : String(value || '');
}

function firstOpenDay(dates: { data(): Record<string, any> }[], today: string): string | null {
  const submitted = new Set(dates.map(item => item.data()).filter(data => data['typeId'] === '5')
    .map(reportDay).filter(day => /^\d{4}-\d{2}-\d{2}$/.test(day)));
  let day = [...submitted].sort()[0] || `${today.slice(0, 7)}-01`;
  while (day < today && submitted.has(day))
    day = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return submitted.has(day) ? null : day;
}

function summaryId(branchId: string, day: string, productId: string): string {
  return `${branchId}_${day.slice(0, 7)}_${productId}`;
}

function summaryDay(data: Record<string, any>, day: string): Record<string, any> {
  return data[`days.${day.slice(8)}`] || data['days']?.[day.slice(8)] || {};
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
      const transfers = snapshot.docs.map(item => ({ id: item.id, ...item.data() } as InventoryTransfer));
      for (const item of transfers) {
        if (item.status === 'pending' && item.expiresAt?.toMillis() <= Date.now())
          void this.expire(item).catch(error => console.error('Unable to expire inventory transfer:', error));
      }
      next(transfers.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0)).slice(0, 20));
    }, error);
  }

  private async expire(item: InventoryTransfer): Promise<void> {
    if (typeof (item as any).sourceReportId !== 'string') return;
    const db = this.firebase.db;
    const ref = doc(db, 'inventoryTransfers', item.id);
    const stateRef = doc(db, 'inventoryTransferDays', `${currentActivityId()}_${item.sourceBranchId}_5_${item.businessDate}`);
    const senderRef = doc(db, 'dailyReports', (item as any).sourceReportId);
    const summaryRef = doc(db, 'product_monthly_summaries', summaryId(item.sourceBranchId, item.businessDate, item.productId));
    await runTransaction(db, async tx => {
      const [fresh, state, sender, summary] = await Promise.all([
        tx.get(ref), tx.get(stateRef), tx.get(senderRef), tx.get(summaryRef),
      ]);
      if (fresh.data()?.['status'] !== 'pending' || fresh.data()?.['activityId'] !== currentActivityId() ||
        fresh.data()?.['expiresAt']?.toMillis?.() > Date.now() ||
        state.data()?.['pendingProducts']?.[item.productId] !== item.id) return;
      tx.update(ref, { status: 'expired', respondedAt: serverTimestamp() });
      tx.update(stateRef, {
        [`pendingProducts.${item.productId}`]: deleteField(),
        [`reservedQuantities.${item.productId}`]: deleteField(),
        [`pendingDeadlines.${item.productId}`]: deleteField(), updatedAt: serverTimestamp(),
      });
      if (sender.exists()) tx.update(senderRef, { pendingTransferQty: 0, transferStatus: 'expired' });
      if (summary.exists()) tx.set(summaryRef, { [`days.${item.businessDate.slice(8)}`]: {
        ...summaryDay(summary.data(), item.businessDate), pendingTransferQty: 0,
      }, updatedAt: serverTimestamp() }, { merge: true });
    });
  }

  async decide(id: string, branchId: string, accept: boolean): Promise<{ status: string; acceptedBusinessDate?: string }> {
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(id) || !/^[a-zA-Z0-9_-]{1,160}$/.test(branchId))
      throw new Error('بيانات التحويل غير صحيحة.');
    const db = this.firebase.db;
    const activityId = currentActivityId();
    const ref = doc(db, 'inventoryTransfers', id);
    const initial = await getDocFromServer(ref);
    if (!initial.exists()) throw new Error('التحويل غير موجود.');
    const item = initial.data() as InventoryTransfer;
    if (item.destinationBranchId !== branchId || initial.data()['activityId'] !== activityId)
      throw new Error('التحويل لا يخص هذا الفرع.');
    const sourceBranch = doc(db, 'branches', item.sourceBranchId);
    const destinationBranch = doc(db, 'branches', branchId);
    const [sourceBranchSnapshot, destinationBranchSnapshot] = await Promise.all([
      getDocFromServer(sourceBranch), getDocFromServer(destinationBranch),
    ]);
    if (!sourceBranchSnapshot.exists() || !destinationBranchSnapshot.exists()) throw new Error('الفرع غير موجود.');
    const user = getAuth(this.firebase.app).currentUser;
    const recipient = destinationBranchSnapshot.data();
    const email = user?.email?.toLowerCase() || '';
    if (!user || (user.uid !== recipient['authUid'] &&
      !(email && recipient['accountEmail'] && email === String(recipient['accountEmail']).toLowerCase()) &&
      !(email && !recipient['authUid'] && email.split('@')[0] === String(recipient['loginName'] || recipient['name'] || '').toLowerCase())))
      throw new Error('هذا الحساب غير مخوّل بالرد على التحويل.');

    let recipientDay = item.businessDate;
    if (accept) {
      const dates = await getDocs(query(collection(db, 'dailyReportsDates'), where('branchId', '==', branchId)));
      recipientDay = firstOpenDay(dates.docs, riyadhDay()) || riyadhDay();
    }
    let recipientReportRef = doc(db, 'dailyReports', `${activityId}_${branchId}_5_${recipientDay}_${item.productId}`);
    if (accept && !(await getDocFromServer(recipientReportRef)).exists()) {
      const marker = await getDocFromServer(doc(db, 'dailyReportsDates', `${branchId}_5_${recipientDay}`));
      if (marker.exists()) {
        const legacy = await getDocs(query(collection(db, 'dailyReports'), where('branchId', '==', branchId),
          where('typeId', '==', '5'), where('productId', '==', item.productId), where('date', '==', marker.data()['date'])));
        if (legacy.size !== 1) throw new Error('سجل الجرد للمستلم غير متاح لهذا المنتج.');
        recipientReportRef = legacy.docs[0].ref;
      }
    }
    return runTransaction(db, async tx => {
      const addProductId = item.addProductId;
      const senderAddRef = addProductId
        ? doc(db, 'dailyReports', `${activityId}_${item.sourceBranchId}_5_${item.businessDate}_${addProductId}`)
        : null;
      const sourceDayRef = doc(db, 'inventoryTransferDays', `${activityId}_${item.sourceBranchId}_5_${item.businessDate}`);
      const destinationDayRef = doc(db, 'inventoryTransferDays', `${activityId}_${branchId}_5_${recipientDay}`);
      const senderRef = doc(db, 'dailyReports', initial.data()['sourceReportId']);
      const sourceMarkerRef = doc(db, 'dailyReportsDates', `${item.sourceBranchId}_5_${item.businessDate}`);
      const destinationMarkerRef = doc(db, 'dailyReportsDates', `${branchId}_5_${recipientDay}`);
      const parentRef = item.returnOfTransferId ? doc(db, 'inventoryTransfers', item.returnOfTransferId) : null;
      const [fresh, sourceDay, destinationDay, sender, receiver, sourceMarker, destinationMarker, parent] = await Promise.all([
        tx.get(ref), tx.get(sourceDayRef), tx.get(destinationDayRef), tx.get(senderRef),
        tx.get(recipientReportRef), tx.get(sourceMarkerRef), tx.get(destinationMarkerRef),
        parentRef ? tx.get(parentRef) : Promise.resolve(null),
      ]);
      if (!fresh.exists() || fresh.data()['status'] !== 'pending') throw new Error('تم الرد على هذا التحويل مسبقًا.');
      const transfer = fresh.data();
      if (transfer['activityId'] !== activityId || transfer['destinationBranchId'] !== branchId ||
        transfer['addProductId'] !== addProductId ||
        transfer['expiresAt']?.toMillis?.() <= Date.now()) throw new Error('انتهت صلاحية التحويل.');
      const quantity = Number(transfer['quantity']);
      const productId = String(transfer['productId']);
      if (!Number.isFinite(quantity) || quantity <= 0 ||
        sourceDay.data()?.['pendingProducts']?.[productId] !== id ||
        Number(sourceDay.data()?.['reservedQuantities']?.[productId]) !== quantity ||
        (sourceMarker.exists() && (!sender.exists() || Number(sender.data()['pendingTransferQty']) !== quantity)) ||
        (!sourceMarker.exists() && sender.exists())) throw new Error('حالة الجرد لا تطابق التحويل.');
      if (accept && destinationMarker.exists() && !receiver.exists()) throw new Error('سجل الجرد للمستلم غير متاح.');
      if (accept && parentRef && (!parent?.exists() || parent.data()['status'] !== 'accepted' ||
        Number(parent.data()['returnedQuantity'] || 0) + quantity > Number(parent.data()['quantity'])))
        throw new Error('كمية الإرجاع تتجاوز الأصل.');

      const senderStockRef = sender.exists() ? doc(db, 'openingStock', sender.data()['openingStockId'] || `${item.sourceBranchId}_5_${productId}`) : null;
      const receiverStockRef = receiver.exists() ? doc(db, 'openingStock', receiver.data()['openingStockId'] || `${branchId}_5_${productId}`) : null;
      const senderSummaryRef = doc(db, 'product_monthly_summaries', summaryId(item.sourceBranchId, item.businessDate, productId));
      const senderAddSummaryRef = senderAddRef
        ? doc(db, 'product_monthly_summaries', summaryId(item.sourceBranchId, item.businessDate, addProductId!))
        : null;
      const receiverSummaryRef = receiver.exists() ? doc(db, 'product_monthly_summaries', summaryId(branchId, recipientDay, productId)) : null;
      const [senderStock, receiverStock, senderSummary, receiverSummary, senderAdd, senderAddSummary] = await Promise.all([
        senderStockRef ? tx.get(senderStockRef) : Promise.resolve(null),
        receiverStockRef ? tx.get(receiverStockRef) : Promise.resolve(null),
        sender.exists() ? tx.get(senderSummaryRef) : Promise.resolve(null),
        receiverSummaryRef ? tx.get(receiverSummaryRef) : Promise.resolve(null),
        sender.exists() && senderAddRef ? tx.get(senderAddRef) : Promise.resolve(null),
        sender.exists() && senderAddSummaryRef ? tx.get(senderAddSummaryRef) : Promise.resolve(null),
      ]);
      if (accept && ((sender.exists() && (!senderStock?.exists() || !senderSummary?.exists())) ||
        (receiver.exists() && (!receiverStock?.exists() || !receiverSummary?.exists()))))
        throw new Error('بيانات الرصيد أو الملخص غير مكتملة.');
      if (accept && sender.exists() && senderAddRef &&
        (!senderAdd?.exists() || !senderAddSummary?.exists() ||
          senderAdd.data()['parentProduct'] !== productId ||
          senderAdd.data()['productId'] !== addProductId ||
          senderAdd.data()['branchId'] !== item.sourceBranchId ||
          senderAdd.data()['typeId'] !== '5' ||
          senderAdd.data()['activityId'] !== activityId))
        throw new Error('سجل الصنف الفرعي للجرد غير مكتمل.');
      const senderClose = sender.exists() ? Number(sender.data()['closeStock']) : 0;
      if (accept && sender.exists() && !Number.isFinite(senderClose))
        throw new Error('المتبقي في تقرير الفرع المُرسل غير صالح.');
      const shortage = accept && sender.exists() ? Math.max(0, quantity - senderClose) : 0;
      const senderCloseAfter = senderClose - quantity + shortage;

      const status = accept ? 'accepted' : 'rejected';
      tx.update(ref, { status, respondedAt: serverTimestamp(), respondedBy: user.uid,
        ...(accept ? { appliedAt: serverTimestamp(), acceptedBusinessDate: recipientDay,
          ...(transfer['transferKind'] === 'returnable' ? { returnedQuantity: 0 } : {}) } : {}) });
      tx.update(sourceDayRef, {
        [`pendingProducts.${productId}`]: deleteField(),
        [`reservedQuantities.${productId}`]: deleteField(),
        [`pendingDeadlines.${productId}`]: deleteField(),
        ...(accept ? { [`acceptedNet.${productId}`]: Number(sourceDay.data()?.['acceptedNet']?.[productId] || 0) + quantity,
          ...(addProductId ? { [`addProducts.${productId}`]: addProductId } : {}),
          [`lockedProducts.${productId}`]: true } : {}), updatedAt: serverTimestamp(),
      });
      if (sender.exists()) tx.update(senderRef, { pendingTransferQty: 0, transferStatus: status,
        ...(accept ? { transfer: Number(sender.data()['transfer'] || 0) + quantity,
          add: Number(sender.data()['add'] || 0) + shortage,
          closeStock: senderCloseAfter } : {}) });
      if (accept && shortage > 0 && senderAddRef && senderAdd?.exists())
        tx.update(senderAddRef, { add: Number(senderAdd.data()['add'] || 0) + shortage,
          updatedAt: serverTimestamp() });
      if (senderSummary?.exists()) {
        const previous = summaryDay(senderSummary.data(), item.businessDate);
        tx.set(senderSummaryRef, { [`days.${item.businessDate.slice(8)}`]: {
          ...previous, pendingTransferQty: 0,
          ...(accept ? { transfer: Number(sender.data()?.['transfer'] || 0) + quantity,
            add: Number(sender.data()?.['add'] || 0) + shortage,
            closeStock: senderCloseAfter } : {}),
        }, updatedAt: serverTimestamp() }, { merge: true });
      }
      if (accept && shortage > 0 && senderAddSummaryRef && senderAddSummary?.exists()) {
        const previous = summaryDay(senderAddSummary.data(), item.businessDate);
        tx.set(senderAddSummaryRef, { [`days.${item.businessDate.slice(8)}`]: {
          ...previous, add: Number(senderAdd!.data()?.['add'] || 0) + shortage,
        }, updatedAt: serverTimestamp() }, { merge: true });
      }
      if (accept) {
        if (parentRef) tx.update(parentRef, { returnedQuantity: Number(parent!.data()!['returnedQuantity'] || 0) + quantity,
          updatedAt: serverTimestamp() });
        tx.set(destinationDayRef, { activityId, branchId, businessDate: recipientDay,
          acceptedNet: { [productId]: Number(destinationDay.data()?.['acceptedNet']?.[productId] || 0) - quantity },
          lockedProducts: { [productId]: true }, updatedAt: serverTimestamp() }, { merge: true });
        if (senderStockRef) tx.update(senderStockRef, { openingStockQnt: increment(shortage - quantity), updatedAt: serverTimestamp() });
        if (receiver.exists()) {
          tx.update(recipientReportRef, { transfer: Number(receiver.data()['transfer'] || 0) - quantity,
            closeStock: Number(receiver.data()['closeStock']) + quantity, transferLocked: true,
            updatedAt: serverTimestamp() });
          tx.update(receiverStockRef!, { openingStockQnt: increment(quantity), updatedAt: serverTimestamp() });
          const previous = summaryDay(receiverSummary!.data()!, recipientDay);
          tx.set(receiverSummaryRef!, { [`days.${recipientDay.slice(8)}`]: { ...previous,
            transfer: Number(receiver.data()['transfer'] || 0) - quantity,
            closeStock: Number(receiver.data()['closeStock']) + quantity },
            updatedAt: serverTimestamp() }, { merge: true });
        }
        for (const updatedBranchId of [sender.exists() ? item.sourceBranchId : null, receiver.exists() ? branchId : null]) {
          if (updatedBranchId) tx.set(doc(db, 'latestReportUpdate', `${updatedBranchId}_5`), {
            activityId, branchId: updatedBranchId, typeId: '5', updatedAt: serverTimestamp(),
          }, { merge: true });
        }
      }
      for (const [updatedBranchId, marker, date] of [[item.sourceBranchId, sourceMarker, item.businessDate],
        [branchId, destinationMarker, recipientDay]] as const) {
        if (marker.exists()) tx.set(doc(db, 'dailyReportsUpdates', `${updatedBranchId}_5_${date}_transfers`), {
          activityId, branchId: updatedBranchId, date: marker.data()['date'], updatedAt: serverTimestamp(),
        }, { merge: true });
      }
      return accept ? { status, acceptedBusinessDate: recipientDay } : { status };
    });
  }

  async send(branchId: string, businessDate: string, draft: TransferDraft,
    availableInDraft: number, sourceReportId?: string, openingStockId?: string): Promise<void> {
    const activityId = currentActivityId();
    const safeId = (value: string) => /^[a-zA-Z0-9_-]{1,160}$/.test(value);
    if (!safeId(branchId) || !safeId(draft.productId) || !safeId(draft.destinationBranchId) ||
      (draft.returnOfTransferId && !safeId(draft.returnOfTransferId)) ||
      (draft.addProductId && (!safeId(draft.addProductId) || draft.addProductId === draft.productId)) ||
      (sourceReportId && !safeId(sourceReportId)) || (openingStockId && !safeId(openingStockId)) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
      !['returnable', 'nonReturnable'].includes(draft.transferKind) ||
      !Number.isFinite(draft.quantity) || draft.quantity <= 0 ||
      !Number.isFinite(availableInDraft) ||
      branchId === draft.destinationBranchId) throw new Error('بيانات التحويل غير صحيحة.');

    const db = this.firebase.db;
    const sourceRef = doc(db, 'branches', branchId);
    const destinationRef = doc(db, 'branches', draft.destinationBranchId);
    const markerRef = doc(db, 'dailyReportsDates', `${branchId}_5_${businessDate}`);
    const senderRef = doc(db, 'dailyReports', sourceReportId || `${activityId}_${branchId}_5_${businessDate}_${draft.productId}`);
    const openingRef = doc(db, 'openingStock', openingStockId || `${branchId}_5_${draft.productId}`);
    const productRef = doc(db, 'products', draft.productId);
    const addProductRef = draft.addProductId ? doc(db, 'products', draft.addProductId) : null;
    const stateRef = doc(db, 'inventoryTransferDays', transferDayId(branchId, businessDate));
    const transferRef = doc(collection(db, 'inventoryTransfers'));
    const parentRef = draft.returnOfTransferId ? doc(db, 'inventoryTransfers', draft.returnOfTransferId) : null;
    const dates = await getDocs(query(collection(db, 'dailyReportsDates'), where('branchId', '==', branchId)));
    const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
    const submitted = new Set(dates.docs.filter(item => item.data()['typeId'] === '5')
      .map(item => String(item.data()['businessDate'] ||
        (item.data()['date']?.toDate?.() ? new Date(item.data()['date'].toDate().getTime() + 3 * 3600000).toISOString().slice(0, 10) : item.data()['date']))));
    let openDay = [...submitted].sort()[0] || `${today.slice(0, 7)}-01`;
    while (openDay < today && submitted.has(openDay))
      openDay = new Date(Date.parse(`${openDay}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    if (submitted.has(openDay) || businessDate !== openDay || businessDate > today)
      throw new Error('يجب إرسال التحويل من يوم الجرد المفتوح.');

    await runTransaction(db, async tx => {
      const [source, destination, marker, sender, opening, product, state, parent, addProduct] = await Promise.all([
        tx.get(sourceRef), tx.get(destinationRef), tx.get(markerRef), tx.get(senderRef),
        tx.get(openingRef), tx.get(productRef), tx.get(stateRef), parentRef ? tx.get(parentRef) : Promise.resolve(null),
        addProductRef ? tx.get(addProductRef) : Promise.resolve(null),
      ]);
      if (!source.exists() || !destination.exists() || source.data()['status'] === 'archived' ||
        destination.data()['status'] === 'archived' || marker.exists() || sender.exists() ||
        !opening.exists() || !product.exists() ||
        opening.data()['branchId'] !== branchId || opening.data()['productId'] !== draft.productId ||
        opening.data()['typeId'] !== '5' || state.data()?.['pendingProducts']?.[draft.productId] ||
        state.data()?.['lockedProducts']?.[draft.productId])
        throw new Error('لا يمكن إرسال التحويل لهذا المنتج أو يوم الجرد.');
      if (parentRef && (!parent?.exists() || parent.data()['status'] !== 'accepted' ||
        parent.data()['transferKind'] !== 'returnable' || parent.data()['activityId'] !== activityId ||
        parent.data()['sourceBranchId'] !== draft.destinationBranchId ||
        parent.data()['destinationBranchId'] !== branchId || parent.data()['productId'] !== draft.productId ||
        Number(parent.data()['returnedQuantity'] || 0) + draft.quantity > Number(parent.data()['quantity'])))
        throw new Error('كمية الإرجاع تتجاوز التحويل الأصلي.');
      const available = Number(opening.data()['openingStockQnt']) - Number(state.data()?.['acceptedNet']?.[draft.productId] || 0);
      if (addProductRef && (!addProduct?.exists() || addProduct.data()['parentProduct'] !== draft.productId))
        throw new Error('صنف الجرد الفرعي لا يتبع المنتج المُرسل.');
      if (!Number.isFinite(available))
        throw new Error('الرصيد المتاح لا يكفي للتحويل.');
      const expiresAt = transferExpiry(today);
      tx.set(transferRef, {
        activityId, sourceBranchId: branchId, sourceBranchName: String(source.data()['name'] || branchId),
        destinationBranchId: draft.destinationBranchId,
        destinationBranchName: String(destination.data()['name'] || draft.destinationBranchId),
        productId: draft.productId, productName: String(draft.productName || draft.productId),
        quantity: draft.quantity, transferKind: draft.transferKind,
        ...(draft.addProductId ? { addProductId: draft.addProductId } : {}),
        ...(parentRef ? { returnOfTransferId: parentRef.id } : {}),
        sourceReportId: senderRef.id, businessDate, typeId: '5', status: 'pending',
        availableAtSend: available, expiresAt, createdAt: serverTimestamp(),
        createdBy: getAuth(this.firebase.app).currentUser?.uid || null,
      });
      tx.set(stateRef, {
        activityId, branchId, businessDate,
        pendingProducts: { [draft.productId]: transferRef.id },
        reservedQuantities: { [draft.productId]: draft.quantity },
        pendingDeadlines: { [draft.productId]: expiresAt },
        updatedAt: serverTimestamp(),
      }, { merge: true });
    });
  }
}
