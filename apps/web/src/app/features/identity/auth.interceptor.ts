import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { tap } from 'rxjs';
import { AuthSessionService } from './auth-session.service';

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const document = inject(DOCUMENT);
  const url = new URL(request.url, document.baseURI);
  const protectedPath = /^\/api\/v1\/(?:auth\/me|profile\/me|(?:proposals|notifications|reassignments|registrations|reputation|admin)(?:\/.*)?|activities\/[^/]+\/(?:management|reschedule|cancel|registrations|attendance(?:\/(?:open|qr|scan|exceptions|close|finalize))?))$/;
  if (url.origin !== document.location.origin || !protectedPath.test(url.pathname)) {
    return next(request);
  }
  const auth = inject(AuthSessionService);
  const token = auth.token();
  if (!token) return next(request);
  const router = inject(Router);
  return next(request.clone({ setHeaders: { Authorization: `Bearer ${token}` } })).pipe(
    tap({
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse && error.status === 401 && auth.expire(token)) {
          void router.navigate(['/iniciar-sesion']);
        }
      },
    }),
  );
};
