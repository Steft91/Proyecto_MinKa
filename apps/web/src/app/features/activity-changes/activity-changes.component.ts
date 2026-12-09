import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { GestionActividad } from '@minka/contracts';
import { finalize } from 'rxjs';
import { ActivityChangesApiService } from './activity-changes-api.service';

@Component({
  selector: 'app-activity-changes',
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <section class="proposal-page">
      <a routerLink="/actividades" class="back-link">← Catálogo</a>
      <h1>Gestionar actividad</h1>
      @if (loading()) { <p role="status">Cargando actividad…</p> }
      @if (error()) { <p class="notice notice-error" role="alert">{{ error() }}</p> }
      @if (activity(); as current) {
        <h2>{{ current.titulo }}</h2>
        @if (current.estado === 'cancelada') {
          <p role="status">Actividad cancelada.</p>
          <p>{{ current.motivo_cancelacion }}</p>
        } @else if (current.estado === 'publicada') {
          <form class="proposal-form" (ngSubmit)="cancel(current.id_actividad)">
            <h3>Cancelar actividad</h3>
            <p>Se cancelarán las inscripciones sin penalización.</p>
            <div class="form-field">
              <label for="cancellation-reason">Motivo de cancelación</label>
              <textarea id="cancellation-reason" [formControl]="reason" maxlength="255"></textarea>
            </div>
            <label><input type="checkbox" [formControl]="confirmation" /> Confirmo la cancelación</label>
            <button class="button-primary" [disabled]="reason.invalid || !confirmation.value || saving()">
              Cancelar actividad
            </button>
          </form>
        }
      }
    </section>
  `,
})
export class ActivityChangesComponent {
  private readonly api = inject(ActivityChangesApiService);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  readonly activity = signal<GestionActividad | null>(null);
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
