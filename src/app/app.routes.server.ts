import { RenderMode, ServerRoute } from '@angular/ssr';

// Firebase browser sessions cannot authenticate prerendered pages.
export const serverRoutes: ServerRoute[] = [
  { path: '', renderMode: RenderMode.Client },
  { path: '**', renderMode: RenderMode.Client }
];
