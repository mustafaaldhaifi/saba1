import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideRouter, RouteReuseStrategy } from '@angular/router';

import { routes } from './app.routes';
import { provideClientHydration, withEventReplay } from '@angular/platform-browser';
import { ActivityRouteReuseStrategy } from './core/activity-route-reuse.strategy';

export const appConfig: ApplicationConfig = {
  providers: [provideZoneChangeDetection({ eventCoalescing: true }), provideRouter(routes),
    { provide: RouteReuseStrategy, useClass: ActivityRouteReuseStrategy }, provideClientHydration(withEventReplay())]
};
