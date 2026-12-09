import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { GestionActividad, PropuestaPropia, ReprogramarActividad } from '@minka/contracts';

@Injectable({ providedIn: 'root' })
export class ActivityChangesApiService {
  private readonly http = inject(HttpClient);

  management(id: string) {
    return this.http.get<GestionActividad>(`/api/v1/activities/${encodeURIComponent(id)}/management`);
  }

  reschedule(id: string, input: ReprogramarActividad, key: string) {
    return this.http.post<PropuestaPropia>(`/api/v1/activities/${encodeURIComponent(id)}/reschedule`, input, {
      headers: { 'Idempotency-Key': key },
    });
  }

  cancel(id: string, motivo: string) {
    return this.http.post<GestionActividad>(`/api/v1/activities/${encodeURIComponent(id)}/cancel`, { motivo });
  }
}
