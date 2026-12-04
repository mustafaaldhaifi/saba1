import { activityIdFromPath, DEFAULT_ACTIVITY_ID } from './activity-context';

export function currentActivityId(): string {
  return activityIdFromPath(typeof window === 'undefined' ? '' : window.location.pathname);
}

function keyFor(key: string, activityId: string): string {
  return `saba1:activity:${encodeURIComponent(activityId)}:${key}`;
}

/** Keeps values in their original format under activity-specific keys. */
export const activityStorage = {
  getItem(key: string): string | null {
    const activityId = currentActivityId();
    let raw = localStorage.getItem(keyFor(key, activityId));
    if (raw === null && activityId === DEFAULT_ACTIVITY_ID && key !== 'pass') {
      const legacy = localStorage.getItem(key);
      if (legacy !== null) {
        try {
          const data: unknown = JSON.parse(legacy);
          if (data && typeof data === 'object' && !Array.isArray(data) && 'activityId' in data &&
              data.activityId && data.activityId !== activityId) return null;
        } catch { /* Plain strings and malformed old caches keep their original behavior. */ }
        this.setItem(key, legacy);
        localStorage.removeItem(key);
        raw = localStorage.getItem(keyFor(key, activityId));
      }
    }
    if (raw === null) return null;
    try {
      const entry: unknown = JSON.parse(raw);
      if (entry && typeof entry === 'object' && !Array.isArray(entry) &&
          Object.keys(entry).length === 2 && 'activityId' in entry && 'value' in entry &&
          typeof entry.value === 'string') {
        if (entry.activityId !== activityId) return null;
        localStorage.setItem(keyFor(key, activityId), entry.value);
        return entry.value;
      }
    } catch { /* Plain strings and existing JSON data are already in the expected format. */ }
    return raw;
  },
  setItem(key: string, value: string): void {
    const activityId = currentActivityId();
    localStorage.setItem(keyFor(key, activityId), String(value));
  },
  removeItem(key: string): void {
    const activityId = currentActivityId();
    localStorage.removeItem(keyFor(key, activityId));
  },
};
