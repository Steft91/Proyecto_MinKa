import { HttpErrorResponse } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { GestionActividad, PropuestaPropia } from '@minka/contracts';
import { finalize } from 'rxjs';
import { AdminReassignmentComponent } from './admin-reassignment.component';
import { ActivityChangesApiService } from './activity-changes-api.service';

@Component({
  selector: 'app-activity-changes',
  imports: [ReactiveFormsModule, RouterLink, DatePipe, AdminReassignmentComponent],
  template: `
    <section class="proposal-page">
      <a routerLink="/actividades" class="back-link">← Catálogo</a>
      <h1>Gestionar actividad</h1>
      @if (loading()) { <p role="status">Cargando actividad…</p> }
      @if (error()) { <p class="notice notice-error" role="alert">{{ error() }}</p> }
      @if (activity(); as current) {
        <header class="proposal-heading">
          <h2>{{ current.titulo }}</h2>
          <p>Horario de la actividad: {{ current.inicio_previsto | date: 'd MMM y, HH:mm' : '-0500' }}
            a {{ current.fin_previsto | date: 'd MMM y, HH:mm' : '-0500' }} (Ecuador continental).</p>
          @if (current.puede_gestionar_asistencia) {
            <p><a class="button-primary button-link" [routerLink]="['/actividades', current.id_actividad, 'asistencia']">Abrir registro de asistencia</a></p>
          }
        </header>
        @if (current.estado === 'cancelada') {
          <div class="notice" role="status"><strong>Actividad cancelada.</strong> {{ current.motivo_cancelacion }}</div>
        } @else if (current.estado === 'publicada') {
          @if (current.puede_administrar) {
            <app-admin-reassignment [activityId]="current.id_actividad" />
          }
          @if (current.puede_reprogramar) {
            <form class="proposal-form" [formGroup]="rescheduling" (ngSubmit)="reschedule(current.id_actividad)">
              <fieldset><legend>Solicitar reprogramación</legend>
              <p>El nuevo horario se evalúa como otra propuesta. Las inscripciones actuales siguen en la actividad original.</p>
              @if (scheduledProposal(); as proposal) {
                <p role="status">Reprogramación enviada a evaluación.</p>
                <p>Nuevo horario: {{ proposal.inicio_previsto | date: 'd MMM y, HH:mm' : '-0500' }}
                  a {{ proposal.fin_previsto | date: 'd MMM y, HH:mm' : '-0500' }}.</p>
                <a [routerLink]="['/mis-propuestas', proposal.id_propuesta]">Consultar reprogramación</a>
              } @else {
                <div class="form-field">
                  <label for="reschedule-start">Nuevo inicio</label>
                  <input id="reschedule-start" type="datetime-local" formControlName="inicio" />
                </div>
                <div class="form-field">
                  <label for="reschedule-end">Nueva finalización</label>
                  <input id="reschedule-end" type="datetime-local" formControlName="fin" />
                </div>
                <p class="form-help">Horario de Ecuador continental (UTC−5).</p>
                <div class="form-field">
                  <label for="reschedule-reason">Motivo de reprogramación</label>
                  <textarea id="reschedule-reason" formControlName="motivo" maxlength="255"></textarea>
                </div>
                <button class="button-primary" [disabled]="rescheduling.invalid || saving()">Enviar a evaluación</button>
              }
              </fieldset>
            </form>
          }
          <form class="proposal-form" (submit)="$event.preventDefault(); cancel(current.id_actividad)">
            <fieldset><legend>Cancelar actividad</legend>
            <p>Se cancelarán las inscripciones sin penalización.</p>
            <div class="form-field">
              <label for="cancellation-reason">Motivo de cancelación</label>
              <textarea id="cancellation-reason" [formControl]="reason" maxlength="255"></textarea>
            </div>
            <label class="confirmation"><input type="checkbox" [formControl]="confirmation" /> Confirmo la cancelación</label>
            <button class="button-primary" [disabled]="reason.invalid || !confirmation.value || saving()">
              Cancelar actividad
            </button>
            </fieldset>
          </form>
        }
      }
    </section>
  `,
  styles: `
    .confirmation { display: flex; align-items: center; gap: 10px; min-height: 44px; }
    .confirmation input { width: 18px; height: 18px; flex: none; accent-color: var(--green); }
  `,
})
export class ActivityChangesComponent {
  private readonly api = inject(ActivityChangesApiService);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  readonly activity = signal<GestionActividad | null>(null);
  private readonly fb = inject(FormBuilder);
  private readonly rescheduleKey = crypto.randomUUID();
  readonly scheduledProposal = signal<PropuestaPropia | null>(null);
  readonly rescheduling = this.fb.nonNullable.group({
    inicio: ['', Validators.required],
    fin: ['', Validators.required],
    motivo: ['', [Validators.required, Validators.maxLength(255), Validators.pattern(/\S/)]],
  });
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly reason = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(255), Validators.pattern(/\S/)],
  });
  readonly confirmation = new FormControl(false, { nonNullable: true });

  constructor() {
    this.api.management(this.id).pipe(
      takeUntilDestroyed(),
      finalize(() => this.loading.set(false)),
    ).subscribe({
      next: (activity) => this.activity.set(activity),
      error: (error: HttpErrorResponse) => this.handleError(error),
    });
  }

  reschedule(id: string): void {
    if (this.rescheduling.invalid || this.saving()) return;
    const { inicio, fin, motivo } = this.rescheduling.getRawValue();
    const start = Date.parse(`${inicio}-05:00`);
    const end = Date.parse(`${fin}-05:00`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start <= Date.now() || end <= start) {
      this.error.set('Elige un horario futuro con finalización posterior al inicio.');
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.api.reschedule(id, {
      inicio_previsto: new Date(start).toISOString(),
      fin_previsto: new Date(end).toISOString(),
      motivo: motivo.trim(),
    }, this.rescheduleKey).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (proposal) => this.scheduledProposal.set(proposal),
      error: (error: HttpErrorResponse) => this.handleError(error),
    });
  }

  cancel(id: string): void {
    if (this.reason.invalid || !this.confirmation.value || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.api.cancel(id, this.reason.value.trim()).pipe(
      finalize(() => this.saving.set(false)),
    ).subscribe({
      next: (activity) => this.activity.set(activity),
      error: (error: HttpErrorResponse) => this.handleError(error),
    });
  }

  private handleError(error: HttpErrorResponse): void {
    this.error.set(error.error?.mensaje ?? 'No pudimos gestionar esta actividad.');
  }
}
