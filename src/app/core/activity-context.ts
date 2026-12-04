export const DEFAULT_ACTIVITY_ID = 'saba-613a3';

const legacySegments = new Set(['login', 'dashboard', 'branch', 'documentation']);

export function activityIdFromPath(path: string): string {
  const segment = path.split(/[?#]/, 1)[0].split('/').filter(Boolean)[0];
  return segment && !legacySegments.has(segment) ? decodeURIComponent(segment) : DEFAULT_ACTIVITY_ID;
}

export function activityPath(page: string, currentPath = ''): string {
  return `/${encodeURIComponent(activityIdFromPath(currentPath))}/${page.replace(/^\/+/, '')}`;
}

export function withActivityId<T extends object>(data: T): T & { activityId: string } {
  const path = typeof window === 'undefined' ? '' : window.location.pathname;
  return { ...data, activityId: activityIdFromPath(path) };
}
