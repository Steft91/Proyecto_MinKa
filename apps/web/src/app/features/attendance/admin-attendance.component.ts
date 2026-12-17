import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ExcepcionAsistencia } from '@minka/contracts';
import { AttendanceApiService } from './attendance-api.service';

@Component({
  selector: 'app-admin-attendance',
  imports: [DatePipe, RouterLink],
  template: `
    <section class="proposal-page">
      <a class="back-link" routerLink="/administracion/propuestas">← Administración</a>
      <header class="proposal-heading"><p class="eyebrow">Administración</p><h1>Revisión de asistencia y finalización</h1></header>
      <p>Revisa excepciones de entrada/salida y los reportes de resultados al finalizar una actividad. Aprobar un resultado aplica su movimiento de reputación; rechazarlo deja ese caso sin movimiento.</p>
      @if (error()) { <div class="notice notice-error" role="alert">{{ error() }}</div> }
      @if (success()) { <div class="notice" role="status">{{ success() }}</div> }
      @if (loading()) { <p role="status">Cargando solicitudes…</p> }
      @if (!loading() && !rows().length) { <div class="state-panel"><h2>No hay excepciones pendientes</h2></div> }
      <div class="proposal-list">
        @for (row of rows(); track row.id_excepcion) {
          <article class="proposal-list-item">
            <div>
              <span class="category-tag">{{ milestoneLabel(row.hito, row.resultado_finalizacion) }} · {{ row.reportada_en | date: 'd MMM y, HH:mm' : '-0500' }}</span>
              <h2>{{ row.titulo_actividad }}</h2>
              <p>Participante: {{ row.nombre_participante }} · Testigo: {{ row.testigo }}</p>
              <p><strong>Motivo:</strong> {{ row.motivo }}</p>
              <p><strong>Evidencia declarada:</strong> {{ row.evidencia }}</p>
              <label [for]="'decision-' + row.id_excepcion">Motivo de la decisión</label>
              <textarea #reason [id]="'decision-' + row.id_excepcion" rows="2" maxlength="500"></textarea>
              <div class="button-row">
                <button class="button-primary" type="button" (click)="decide(row, 'aprobada', reason.value)">Aprobar evidencia</button>
                <button class="button-text" type="button" (click)="decide(row, 'rechazada', reason.value)">Rechazar evidencia</button>
              </div>
            </div>
          </article>
        }
      </div>
      <section aria-labelledby="attendance-history-title">
        <h2 id="attendance-history-title">Historial de asistencia y finalización</h2>
        @if (historyLoading()) { <p role="status">Cargando historial…</p> }
        @if (!historyLoading() && !history().length) { <p>Aún no hay decisiones registradas.</p> }
        <div class="proposal-list">
          @for (row of history(); track row.id_excepcion) {
            <article class="proposal-list-item">
              <div>
                <span class="category-tag">{{ milestoneLabel(row.hito, row.resultado_finalizacion) }} · {{ row.estado }} · {{ (row.resuelta_en ?? row.reportada_en) | date: 'd MMM y, HH:mm' : '-0500' }}</span>
                <h3>{{ row.titulo_actividad }}</h3>
                <p>Participante: {{ row.nombre_participante }}@if (row.nombre_revisor) { · Revisó: {{ row.nombre_revisor }} }</p>
                <p><strong>Decisión:</strong> {{ row.decision_motivo || 'Sin motivo registrado' }}</p>
                @if (row.hito === 'finalizacion' && row.estado === 'aprobada') {
                  <button class="button-secondary" type="button" [disabled]="saving()" (click)="retry(row)">Reintentar liquidación de reputación</button>
                }
              </div>
            </article>
          }
        </div>
      </section>
    </section>
  `,
})
export class AdminAttendanceComponent {
  private readonly api = inject(AttendanceApiService);
  readonly rows = signal<ExcepcionAsistencia[]>([]);
  readonly history = signal<ExcepcionAsistencia[]>([]);
  readonly loading = signal(true);
  readonly historyLoading = signal(true);
  readonly error = signal('');
  readonly success = signal('');
  readonly saving = signal(false);

  constructor() { this.load(); }
  milestoneLabel(hito: string, result: ExcepcionAsistencia['resultado_finalizacion']) {
    if (hito === 'finalizacion') {
      if (!result) return 'Finalización · resultado no especificado';
      return ({ participacion_completa: 'Finalización · participación completa', asistencia_sin_actividad: 'Finalización · solo asistencia (−2 puntos)', inasistencia_confirmada: 'Finalización · inasistencia' } as Record<NonNullable<ExcepcionAsistencia['resultado_finalizacion']>, string>)[result];
    }
    return hito === 'entrada' ? 'Entrada' : 'Salida';
  }
  decide(row: ExcepcionAsistencia, decision: 'aprobada' | 'rechazada', motivo: string) {
    if (this.saving()) return;
    if (!motivo.trim()) { this.error.set('Escribe el motivo de la decisión administrativa.'); return; }
    this.saving.set(true); this.error.set(''); this.success.set('');
    this.api.decide(row.id_excepcion, decision, motivo.trim()).subscribe({
      next: () => { this.saving.set(false); this.success.set(`Excepción de ${row.hito} ${decision}.`); this.load(); this.loadHistory(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.error.set(error.error?.mensaje ?? 'No se pudo resolver la excepción.'); },
    });
  }
  retry(row: ExcepcionAsistencia) {
    if (this.saving()) return;
    this.saving.set(true); this.error.set(''); this.success.set('');
    this.api.retrySettlement(row.id_excepcion).subscribe({
      next: () => { this.saving.set(false); this.success.set(`Liquidación de ${row.nombre_participante} aplicada o confirmada. Los reintentos no duplican puntos.`); this.loadHistory(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.error.set(error.error?.mensaje ?? 'No se pudo liquidar la reputación.'); },
    });
  }
  private load() {
    this.loading.set(true);
    this.api.pending().subscribe({
      next: (rows) => { this.rows.set(rows); this.loading.set(false); },
      error: (error: HttpErrorResponse) => { this.error.set(error.status === 401 || error.status === 403 ? 'Esta sección requiere una cuenta administradora.' : 'No se pudieron cargar las excepciones.'); this.loading.set(false); },
    });
    this.loadHistory();
  }
  private loadHistory() {
    this.historyLoading.set(true);
    this.api.history().subscribe({
      next: (rows) => { this.history.set(rows); this.historyLoading.set(false); },
      error: () => { this.historyLoading.set(false); },
    });
  }
}
