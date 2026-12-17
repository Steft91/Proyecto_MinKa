import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import type { SolicitudReasignacion } from '@minka/contracts';
import { finalize } from 'rxjs';
import { ActivityChangesApiService } from './activity-changes-api.service';
import { ESTADOS_REASIGNACION } from './reassignment-labels';

@Component({
  selector: 'app-reassignment-requests',
  template: `
    <section class="proposal-page">
      <h1>Mis reasignaciones</h1>
      @if (error()) { <p class="notice notice-error" role="alert">{{ error() }}</p> }
      @if (loading()) { <p role="status">Cargando solicitudes…</p> }
      @for (request of requests(); track request.id_reasignacion) {
        <article class="detail-description">
          <h2>{{ request.titulo }}</h2>
          <p>Estado: {{ labels[request.estado] }}</p>
          <p>{{ request.motivo }}</p>
          @if (request.estado === 'pendiente') {
            <button class="button-primary" [disabled]="busy()" (click)="respond(request.id_reasignacion, 'aceptar')">Aceptar</button>
            <button class="button-text" [disabled]="busy()" (click)="respond(request.id_reasignacion, 'rechazar')">Rechazar</button>
          }
        </article>
      } @empty {
        @if (!loading() && !error()) { <p>No tienes solicitudes de reasignación.</p> }
      }
    </section>
  `,
})
export class ReassignmentRequestsComponent {
  private readonly api = inject(ActivityChangesApiService);
  readonly labels = ESTADOS_REASIGNACION;
  readonly requests = signal<SolicitudReasignacion[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');

  constructor() {
    this.api.reassignments().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: (requests) => this.requests.set(requests),
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  respond(id: string, decision: 'aceptar' | 'rechazar'): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.respond(id, decision).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: (saved) => this.requests.update(
        (requests) => requests.map((request) => request.id_reasignacion === id ? saved : request),
      ),
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  private fail(error: HttpErrorResponse): void {
    this.error.set(error.error?.mensaje ?? 'No se pudieron gestionar las solicitudes.');
  }
}
