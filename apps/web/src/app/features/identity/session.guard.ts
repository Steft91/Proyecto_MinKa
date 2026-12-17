import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { AuthSessionService } from './auth-session.service';

export const requireSession: CanActivateFn = () => {
  const auth = inject(AuthSessionService);
  const router = inject(Router);
  return auth.restoreSession().pipe(
    map((session) => session ? true : router.createUrlTree(['/iniciar-sesion'])),
  );
};

export const requireAdministrator: CanActivateFn = () => {
  const auth = inject(AuthSessionService);
  const router = inject(Router);
  return auth.restoreSession().pipe(
    map((session) => {
      if (!session) return router.createUrlTree(['/iniciar-sesion']);
      return auth.canAdminister() || router.createUrlTree(['/iniciar-sesion'], {
        queryParams: { acceso: 'administracion' },
      });
    }),
  );
};

export const requireCitizen: CanActivateFn = () => {
  const auth = inject(AuthSessionService);
  const router = inject(Router);
  return auth.restoreSession().pipe(
    map((session) => {
      if (!session) return router.createUrlTree(['/iniciar-sesion']);
      if (auth.canAdminister()) return router.createUrlTree(['/administracion/propuestas']);
      return true;
    }),
  );
};
