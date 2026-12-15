import { Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, startWith, Subject, switchMap } from 'rxjs';
import type { AccionHistorialPropuesta, EventoHistorialPropuesta, PropuestaPropia } from '@minka/contracts';
import { ProposalsApiService } from './proposals-api.service';
import { ESTADOS_PROPUESTA } from './my-proposals.component';

const ACCIONES: Record<AccionHistorialPropuesta, string> = {
  propuesta_editada: 'Propuesta editada',
  propuesta_creada: 'Propuesta presentada',
  evaluacion_aplicada: 'Evaluación registrada',
  evaluacion_derivada: 'Enviada a revisión',
  revision_administrativa: 'Decisión administrativa',
};

interface HistoryState {
  loading: boolean;
  entries: EventoHistorialPropuesta[];
  error: boolean;
}

@Component({
  selector: 'app-my-proposal-detail',
  imports: [DatePipe, RouterLink],
  styles: `
    .proposal-history { margin-top: 1.5rem; overflow-wrap: anywhere; }
    .proposal-history ol { padding-inline-start: 1.25rem; }
    .proposal-history li + li { margin-top: 1rem; }
    .proposal-history li p { margin: 0.25rem 0 0; }
  `,
  template: `
    <section class="proposal-page">
      <a class="back-link" routerLink="/mis-propuestas">← Mis propuestas</a>
      @if (state(); as result) {
        @if (result.loading) {
          <p role="status">Cargando propuesta…</p>
        } @else if (result.error) {
          <div class="state-panel" role="alert">
            <p>{{ result.error }}</p>
            <a routerLink="/mis-propuestas">Volver a mis propuestas</a>
          </div>
        } @else if (result.proposal; as proposal) {
          <header class="detail-heading">
            <span class="category-tag">{{ labels[proposal.estado] }}</span>
            <h1>{{ proposal.titulo }}</h1>
            <p>Versión {{ proposal.version_actual }}</p>
            @if (proposal.actividad; as activity) {
              <p [class.notice]="activity.estado === 'cancelada'">
                Actividad {{ activity.estado }}.
                @if (activity.motivo_cancelacion) { {{ activity.motivo_cancelacion }} }
              </p>
            }
            @if (proposal.reprogramacion_de; as origin) {
              <div class="notice">
                <strong>Propuesta de reprogramación</strong>
                @if (origin.id_actividad) {
                  <a [routerLink]="['/actividades', origin.id_actividad]">Consultar actividad original</a>
                }
                <p>Horario original: {{ origin.inicio | date: 'd MMM y, HH:mm' : '-0500' }}
                  a {{ origin.fin | date: 'd MMM y, HH:mm' : '-0500' }}.</p>
                <p>Horario propuesto: {{ proposal.inicio_previsto | date: 'd MMM y, HH:mm' : '-0500' }}
                  a {{ proposal.fin_previsto | date: 'd MMM y, HH:mm' : '-0500' }}.</p>
              </div>
            }
            @if (proposal.estado !== 'aprobada' && proposal.estado !== 'retirada') {
              <a class="button-text" [routerLink]="['/mis-propuestas', proposal.id_propuesta, 'editar']">
                Editar propuesta
              </a>
            }
          </header>
          <div class="detail-layout">
            <div class="detail-description">
              <h2>Descripción</h2>
              <p>{{ proposal.descripcion }}</p>
              <h2>Finalidad comunitaria</h2>
              <p>{{ proposal.finalidad_comunitaria }}</p>
            </div>
            <aside class="detail-facts">
              <h2>Lugar y horario propuestos</h2>
              <dl>
                <div>
                  <dt>Dirección</dt>
                  <dd>{{ proposal.direccion_lugar }}</dd>
                </div>
                <div>
                  <dt>Inicio</dt>
                  <dd>{{ proposal.inicio_previsto | date: 'd MMM y, HH:mm' : '-0500' }}</dd>
                </div>
                <div>
                  <dt>Finalización</dt>
                  <dd>{{ proposal.fin_previsto | date: 'd MMM y, HH:mm' : '-0500' }}</dd>
                </div>
                <div>
                  <dt>Cupo máximo</dt>
                  <dd>{{ proposal.cupo_maximo }}</dd>
                </div>
              </dl>
              <p class="timezone-note">Horarios de Ecuador continental (UTC−5).</p>
            </aside>
          </div>
          <section class="detail-description proposal-history" aria-labelledby="proposal-history-title">
            <h2 id="proposal-history-title">Historial de la propuesta</h2>
            @if (history(); as timeline) {
              @if (timeline.loading) {
                <p role="status">Cargando historial…</p>
              } @else if (timeline.error) {
                <p role="alert">No pudimos cargar el historial.</p>
                <button class="button-text" type="button" (click)="reloadHistory()">Reintentar historial</button>
              } @else if (timeline.entries.length === 0) {
                <p>Aún no hay cambios registrados.</p>
              } @else {
                <ol>
                  @for (entry of timeline.entries; track entry.id_evento) {
                    <li>
                      <strong>{{ actions[entry.accion] }}</strong>
                      @if (entry.version_propuesta; as version) {
                        <span> · Versión {{ version }}</span>
                      }
                      <p>
                        <time [attr.datetime]="entry.ocurrido_en">
                          {{ entry.ocurrido_en | date: 'd MMM y, HH:mm' : '-0500' }}
                        </time>
                        @if (entry.estado_nuevo; as next) {
                          <span> · {{ labels[next] }}</span>
                        }
                      </p>
                      @if (entry.motivo; as reason) {
                        <p>{{ reason }}</p>
                      }
                    </li>
                  }
                </ol>
              }
            }
          </section>
        }
      }
    </section>
  `,
})
export class MyProposalDetailComponent {
  private readonly api = inject(ProposalsApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly refreshHistory = new Subject<void>();
  readonly labels = ESTADOS_PROPUESTA;
  readonly actions = ACCIONES;

  readonly history = toSignal(
    this.route.paramMap.pipe(
      switchMap((params) =>
        this.refreshHistory.pipe(
          startWith(undefined),
          switchMap(() => {
            const initial: HistoryState = { loading: true, entries: [], error: false };
            return this.api.history(params.get('id') ?? '').pipe(
              map((entries) => ({ ...initial, loading: false, entries })),
              catchError(() => of({ ...initial, loading: false, error: true })),
              startWith(initial),
            );
          }),
        ),
      ),
    ),
  );

  reloadHistory(): void {
    this.refreshHistory.next();
  }
  readonly state = toSignal(
    this.route.paramMap.pipe(
      switchMap((params) => {
        const initial: { loading: boolean; proposal: PropuestaPropia | null; error: string } = {
          loading: true,
          proposal: null,
          error: '',
        };
        return this.api.detail(params.get('id') ?? '').pipe(
          map((proposal) => ({ ...initial, loading: false, proposal })),
          catchError((error: HttpErrorResponse) =>
            of({
              ...initial,
              loading: false,
              error:
                error.status === 401
                  ? 'Necesitas iniciar sesión para consultar esta propuesta.'
                  : error.status === 403 || error.status === 404
                    ? 'No puedes consultar esta propuesta.'
                    : 'No pudimos cargar la propuesta.',
            }),
          ),
          startWith(initial),
        );
      }),
    ),
  );
}
