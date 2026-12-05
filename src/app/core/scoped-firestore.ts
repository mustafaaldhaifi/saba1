import {
  DocumentReference, DocumentSnapshot, Query, getDoc as readDoc,
  getDocFromServer as readDocFromServer, getDocs as readDocs,
  onSnapshot as watch, runTransaction as transact, Transaction, or, query, where,
} from 'firebase/firestore';
import { currentActivityId } from './activity-storage';

export * from 'firebase/firestore';

function includesActivity(data: Record<string, unknown> | undefined, id: string): boolean {
  return data?.['activityId'] === id ||
    (Array.isArray(data?.['activityId']) && data['activityId'].includes(id)) ||
    (Array.isArray(data?.['activityIds']) && data['activityIds'].includes(id));
}

function scope(reference: Query | DocumentReference): Query | DocumentReference {
  if (reference instanceof DocumentReference) return reference;
  const path = (reference as unknown as { _query: { path: { lastSegment(): string } } })._query.path;
  const name = path.lastSegment();
  if (name === 'activities' || name === 'types') return reference;
  const id = currentActivityId();
  if (name === 'branches') {
    return query(reference, or(where('activityId', '==', id), where('activityId', 'array-contains', id),
      where('activityIds', 'array-contains', id)));
  }
  return query(reference, where('activityId', '==', id));
}

function checkDocument<T>(snapshot: DocumentSnapshot<T>): DocumentSnapshot<T> {
  if (snapshot.exists() && !['activities', 'types'].includes(snapshot.ref.parent.id) &&
      !includesActivity(snapshot.data() as Record<string, unknown>, currentActivityId())) {
    throw new Error('This document does not belong to the current activity.');
  }
  return snapshot;
}

export const getDocs: typeof readDocs = ((reference: Query) => readDocs(scope(reference) as Query)) as typeof readDocs;
export const getDoc: typeof readDoc = (async (reference: DocumentReference) =>
  checkDocument(await readDoc(reference))) as typeof readDoc;
export const getDocFromServer: typeof readDocFromServer = (async (reference: DocumentReference) =>
  checkDocument(await readDocFromServer(reference))) as typeof readDocFromServer;

export const runTransaction: typeof transact = ((database: Parameters<typeof transact>[0],
  update: (transaction: Transaction) => Promise<unknown>, options?: Parameters<typeof transact>[2]) =>
  transact(database, transaction => {
    const guarded = new Proxy(transaction, {
      get(target, property) {
        if (property === 'get') return async (reference: DocumentReference) =>
          checkDocument(await target.get(reference));
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    return update(guarded);
  }, options)) as typeof transact;

export const onSnapshot: typeof watch = ((reference: Query | DocumentReference, ...callbacks: unknown[]) => {
  if (reference instanceof DocumentReference) {
    const index = typeof callbacks[0] === 'function' ? 0 : 1;
    const next = callbacks[index];
    if (typeof next === 'function') callbacks[index] = (snapshot: DocumentSnapshot) => {
      try { (next as (snapshot: DocumentSnapshot) => void)(checkDocument(snapshot)); }
      catch (error) {
        const onError = callbacks[index + 1];
        if (typeof onError === 'function') (onError as (error: unknown) => void)(error);
        else console.error(error);
      }
    };
  }
  return (watch as (...args: unknown[]) => ReturnType<typeof watch>)(scope(reference), ...callbacks);
}) as typeof watch;
