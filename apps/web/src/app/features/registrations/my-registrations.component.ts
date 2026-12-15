import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { RegistrationSummary } from '@minka/contracts';
import { finalize } from 'rxjs';
import { registrationError, registrationLabels, RegistrationsApiService } from './registrations-api.service';

@Component({
  selector: 'app-my-registrations',
  imports: [DatePipe, RouterLink],
  template: `
    <section class="proposal-page">
      <header class="proposal-heading"><h1>Mis inscripciones</h1></header>
      @if (loading()) { <div class="state-panel" role="status">Cargando inscripciones…</div> }
      @if (error()) {
        <p class="notice notice-error" role="alert">{{ error() }}</p>
        <button type="button" class="button-text" (click)="load()">Reintentar consulta</button>
      }
      @if (!loading() && !error() && !rows().length) {
        <div class="state-panel">
          <p>Aún no tienes inscripciones.</p>
          <a class="detail-link" routerLink="/actividades">Explorar actividades</a>
        </div>
      }
      <div class="proposal-list">
        @for (row of rows(); track row.id_inscripcion) {
          <article class="proposal-list-item">
            <div>
              <span class="category-tag">{{ labels[row.estado] }}</span>
              <h2>{{ row.actividad?.titulo ?? 'Actividad' }}</h2>
              @if (row.actividad; as activity) {
                <p>{{ activity.inicio | date: 'd MMM y, HH:mm' : '-0500' }}</p>
                @if (activity.publicada) {
                  <a class="detail-link" [routerLink]="['/actividades', row.id_actividad]">Ver actividad</a>
                }
              }
              @if (row.penalizacion_pendiente) { <p>Cancelación tardía: ajuste de reputación pendiente.</p> }
            </div>
            @if (row.estado === 'activa') {
              @if (confirming() === row.id_inscripcion) {
                <div>
                  <p>Si cancelas dentro de las 24 horas previas, se aplicará la regla de cancelación tardía.</p>
                  <label for="registration-reason">Motivo (opcional)</label>
                  <input id="registration-reason" maxlength="255" #reason />
                  <button type="button" class="button-primary" (click)="cancel(row, reason.value)" [disabled]="busy()">Confirmar cancelación</button>
                  <button type="button" class="button-text" (click)="confirming.set(null)" [disabled]="busy()">Conservar inscripción</button>
                </div>
              } @else {
                <button type="button" class="button-text" (click)="confirming.set(row.id_inscripcion)" [disabled]="busy()">Cancelar inscripción</button>
              }
            }
          </article>
        }
      </div>
    </section>
  `,
})
export class MyRegistrationsComponent {
  private readonly api = inject(RegistrationsApiService);
  protected readonly rows = signal<RegistrationSummary[]>([]);
  protected readonly labels = registrationLabels;
  protected readonly error = signal('');
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly confirming = signal<string | null>(null);

  constructor() { this.load(); }

  protected load(): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    this.api.mine().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: (rows) => this.rows.set(rows), error: (error: unknown) => this.error.set(registrationError(error)),
    });
  }

  protected cancel(row: RegistrationSummary, reason: string): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.cancel(row.id_inscripcion, reason.trim()).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: (updated) => {
        this.rows.update((rows) => rows.map((item) =>
          item.id_inscripcion === updated.id_inscripcion ? { ...item, ...updated } : item));
        this.confirming.set(null);
      },
      error: (error: unknown) => this.error.set(registrationError(error)),
    });
  }
}
