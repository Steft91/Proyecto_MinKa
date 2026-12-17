import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { CodigoQrTemporal, ExcepcionAsistencia, HitoQrAsistencia, PanelAsistencia, ReporteFinalizacionAsistencia, ResultadoEscaneoAsistencia } from '@minka/contracts';

@Injectable({ providedIn: 'root' })
export class AttendanceApiService {
  private readonly http = inject(HttpClient);
  panel(id: string) {
    return this.http.get<PanelAsistencia>(`/api/v1/activities/${encodeURIComponent(id)}/attendance`);
  }
  open(id: string) {
    return this.http.post(`/api/v1/activities/${encodeURIComponent(id)}/attendance/open`, {});
  }
  issueQr(id: string, hito: HitoQrAsistencia) {
    return this.http.post<CodigoQrTemporal>(`/api/v1/activities/${encodeURIComponent(id)}/attendance/qr`, { hito });
  }
  scan(id: string, input: { token: string; latitud: number; longitud: number; precision_m: number }) {
    return this.http.post<ResultadoEscaneoAsistencia>(`/api/v1/activities/${encodeURIComponent(id)}/attendance/scan`, input);
  }
  report(id: string, input: { id_usuario: string; hito: 'entrada' | 'salida'; motivo: string; testigo: string; evidencia: string }) {
    return this.http.post(`/api/v1/activities/${encodeURIComponent(id)}/attendance/exceptions`, input);
  }
  close(id: string) {
    return this.http.post(`/api/v1/activities/${encodeURIComponent(id)}/attendance/close`, {});
  }
  finalize(id: string, report: ReporteFinalizacionAsistencia) {
    return this.http.post(`/api/v1/activities/${encodeURIComponent(id)}/attendance/finalize`, report);
  }
  pending() {
    return this.http.get<ExcepcionAsistencia[]>('/api/v1/admin/attendance/exceptions');
  }
  history() {
    return this.http.get<ExcepcionAsistencia[]>('/api/v1/admin/attendance/exceptions/history');
  }
  retrySettlement(id: string) {
    return this.http.post('/api/v1/admin/attendance/exceptions/' + encodeURIComponent(id) + '/retry-settlement', {});
  }
  decide(id: string, decision: 'aprobada' | 'rechazada', motivo: string) {
    return this.http.post(`/api/v1/admin/attendance/exceptions/${encodeURIComponent(id)}/decision`, { decision, motivo });
  }
}
