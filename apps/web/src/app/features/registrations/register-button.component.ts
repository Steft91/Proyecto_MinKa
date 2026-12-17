import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ActividadPublica, RegistrationSummary } from '@minka/contracts';
import { finalize } from 'rxjs';
import { AuthSessionService } from '../identity/auth-session.service';
import { registrationError, registrationLabels, RegistrationsApiService } from './registrations-api.service';

@Component({
  selector: 'app-register-button',
  imports: [RouterLink],
  template: `
    <section class="registration-actions" aria-label="Inscripción">
      @if (auth.canAdminister()) {
        <p class="form-help">La cuenta de administración puede consultar actividades, pero no inscribirse como participante.</p>
      } @else if (!auth.session()) {
        <a class="detail-link" routerLink="/iniciar-sesion">Inicia sesión para inscribirte</a>
      } @else if (loading()) {
        <p role="status">Consultando tu inscripción…</p>
      } @else {
        @if (entry(); as row) {
          <p role="status">{{ labels[row.estado] }}</p>
          <a class="detail-link" routerLink="/mis-inscripciones">Mis inscripciones</a>
        }
        @if (restriction(); as reason) {
          <p class="form-help">{{ reason }}</p>
        } @else if (entry()?.estado !== 'activa' && entry()?.estado !== 'pendiente_suspension') {
          <button class="button-primary" type="button" (click)="register()" [disabled]="saving()">Inscribirme</button>
        }
        @if (error()) { <p class="field-error" role="alert">{{ error() }}</p> }
      }
    </section>
  `,
  styles: `.registration-actions { margin-top: 20px; } .registration-actions p { margin-bottom: 8px; }`,
})
export class RegisterButtonComponent {
  readonly activity = input.required<ActividadPublica>();
  readonly changed = output<void>();
  protected readonly auth = inject(AuthSessionService);
  private readonly api = inject(RegistrationsApiService);
  protected readonly entry = signal<RegistrationSummary | null>(null);
  protected readonly labels = registrationLabels;
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly restriction = computed(() => {
    const session = this.auth.session();
    if (this.auth.canAdminister()) return 'La cuenta de administración no puede inscribirse como participante.';
    if (!session || session.estado !== 'activo') return 'Tu cuenta debe estar activa.';
    if (!session.perfil_completo || !session.mayor_edad) return 'Completa tu perfil y verifica que seas mayor de edad.';
    const status = this.entry()?.estado;
    if (status === 'activa' || status === 'pendiente_suspension') return '';
    if (status === 'cancelada_actividad') return 'La actividad fue cancelada.';
    if (Date.parse(this.activity().inicio_previsto) <= Date.now()) return 'La actividad ya comenzó.';
    if (!this.activity().cupos_disponibles) return 'No quedan cupos disponibles.';
    return '';
  });

  constructor() {
    effect((cleanup) => {
      const id = this.activityId();
      this.entry.set(null);
      if (!this.auth.session() || this.auth.canAdminister()) return;
      this.loading.set(true);
      const request = this.api.mine().pipe(finalize(() => this.loading.set(false))).subscribe({
        next: (rows) => this.entry.set(rows.find((row) => row.id_actividad === id) ?? null),
        error: (error: unknown) => this.error.set(registrationError(error)),
      });
      cleanup(() => request.unsubscribe());
    });
  }

  private readonly activityId = computed(() => this.activity().id_actividad);

  protected register(): void {
    if (this.auth.canAdminister() || this.saving() || this.restriction() || this.entry()?.estado === 'activa' ||
        this.entry()?.estado === 'pendiente_suspension') return;
    this.saving.set(true);
    this.error.set('');
    this.api.register(this.activity().id_actividad).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (row) => { this.entry.set(row); this.changed.emit(); },
      error: (error: unknown) => this.error.set(registrationError(error)),
    });
  }
}
