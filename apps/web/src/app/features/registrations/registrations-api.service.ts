import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { RegistrationSummary } from '@minka/contracts';

export const registrationLabels: Record<RegistrationSummary['estado'], string> = {
  activa: 'Inscripción activa', pendiente_suspension: 'Pendiente por suspensión',
  cancelada_ciudadano: 'Cancelada por ti', cancelada_suspension: 'Cancelada por suspensión',
  cancelada_actividad: 'Actividad cancelada',
};

export function registrationError(error: unknown) {
  if (error instanceof HttpErrorResponse && typeof error.error?.mensaje === 'string') return error.error.mensaje;
  return 'No pudimos completar la operación. Intenta nuevamente.';
}

@Injectable({ providedIn: 'root' })
export class RegistrationsApiService {
  private readonly http = inject(HttpClient);
  mine() { return this.http.get<RegistrationSummary[]>('/api/v1/registrations/me'); }
  register(id: string) {
    return this.http.post<RegistrationSummary>(`/api/v1/activities/${encodeURIComponent(id)}/registrations`, {});
  }
  cancel(id: string, motivo?: string) {
    return this.http.delete<RegistrationSummary>(`/api/v1/registrations/${encodeURIComponent(id)}`, {
      body: motivo ? { motivo } : {},
    });
  }
}
