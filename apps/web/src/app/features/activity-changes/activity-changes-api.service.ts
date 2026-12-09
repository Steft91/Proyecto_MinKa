import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { GestionActividad, PanelReasignacion, PropuestaPropia, ReprogramarActividad, SolicitudReasignacion } from '@minka/contracts';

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

  reassignmentPanel(id: string) {
    return this.http.get<PanelReasignacion>(`/api/v1/admin/activities/${encodeURIComponent(id)}/reassign`);
  }

  propose(id: string, input: { id_candidato: string; motivo: string }) {
    return this.http.post<SolicitudReasignacion>(`/api/v1/admin/activities/${encodeURIComponent(id)}/reassign`, input);
  }

  execute(id: string) {
    return this.http.post<SolicitudReasignacion>(`/api/v1/admin/reassignments/${encodeURIComponent(id)}/execute`, {});
  }

  reassignments() {
    return this.http.get<SolicitudReasignacion[]>('/api/v1/reassignments/me');
  }

  respond(id: string, decision: 'aceptar' | 'rechazar') {
    return this.http.post<SolicitudReasignacion>(`/api/v1/reassignments/${encodeURIComponent(id)}/respond`, { decision });
  }

  cancel(id: string, motivo: string) {
    return this.http.post<GestionActividad>(`/api/v1/activities/${encodeURIComponent(id)}/cancel`, { motivo });
  }
}
