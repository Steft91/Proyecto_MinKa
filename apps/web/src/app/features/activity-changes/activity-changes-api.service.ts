import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { GestionActividad } from '@minka/contracts';

@Injectable({ providedIn: 'root' })
export class ActivityChangesApiService {
  private readonly http = inject(HttpClient);

  management(id: string) {
    return this.http.get<GestionActividad>(`/api/v1/activities/${encodeURIComponent(id)}/management`);
  }

  cancel(id: string, motivo: string) {
    return this.http.post<GestionActividad>(`/api/v1/activities/${encodeURIComponent(id)}/cancel`, { motivo });
  }
}
