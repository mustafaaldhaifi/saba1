import { activityIdFromPath, DEFAULT_ACTIVITY_ID } from './activity-context';

export function currentActivityId(): string {
  return activityIdFromPath(typeof window === 'undefined' ? '' : window.location.pathname);
}

function keyFor(key: string, activityId: string): string {
  return `${encodeURIComponent(activityId)}:${key}`;
}

function previousKeyFor(key: string, activityId: string): string {
  return `saba1:activity:${encodeURIComponent(activityId)}:${key}`;
}

function directValue(raw: string, activityId: string): string | null {
  try {
    const entry: unknown = JSON.parse(raw);
    if (entry && typeof entry === 'object' && !Array.isArray(entry) &&
        Object.keys(entry).length === 2 && 'activityId' in entry && 'value' in entry &&
        typeof entry.value === 'string') {
      return entry.activityId === activityId ? entry.value : null;
    }
  } catch { /* Plain strings and existing JSON data are already in the expected format. */ }
  return raw;
}

/** Keeps values in their original format under activity-specific keys. */
export const activityStorage = {
  getItem(key: string): string | null {
    const activityId = currentActivityId();
    const raw = localStorage.getItem(keyFor(key, activityId));
    if (raw === null) {
      const previous = localStorage.getItem(previousKeyFor(key, activityId));
      if (previous !== null) {
        const value = directValue(previous, activityId);
        if (value === null) return null;
        localStorage.setItem(keyFor(key, activityId), value);
        localStorage.removeItem(previousKeyFor(key, activityId));
        return value;
      }
    }
    if (raw === null && activityId === DEFAULT_ACTIVITY_ID && key !== 'pass') {
      const legacy = localStorage.getItem(key);
      if (legacy !== null) {
        try {
          const data: unknown = JSON.parse(legacy);
          if (data && typeof data === 'object' && !Array.isArray(data) && 'activityId' in data &&
              data.activityId && data.activityId !== activityId) return null;
        } catch { /* Plain strings and malformed old caches keep their original behavior. */ }
        localStorage.setItem(keyFor(key, activityId), legacy);
        localStorage.removeItem(key);
        return legacy;
      }
    }
    if (raw === null) return null;
    const value = directValue(raw, activityId);
    if (value !== null && value !== raw) localStorage.setItem(keyFor(key, activityId), value);
    return value;
  },
  setItem(key: string, value: string): void {
    const activityId = currentActivityId();
    localStorage.setItem(keyFor(key, activityId), String(value));
  },
  removeItem(key: string): void {
    const activityId = currentActivityId();
    localStorage.removeItem(keyFor(key, activityId));
    localStorage.removeItem(previousKeyFor(key, activityId));
    if (activityId === DEFAULT_ACTIVITY_ID && key !== 'pass') localStorage.removeItem(key);
  },
};
