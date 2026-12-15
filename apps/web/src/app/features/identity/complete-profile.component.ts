import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { AuthSessionService } from './auth-session.service';
import type { SesionActual } from '@minka/contracts';
import { finalize } from 'rxjs';

@Component({
  selector: 'app-complete-profile',
  standalone: true,
  imports: [ReactiveFormsModule],
  template: `
    <section class="proposal-page" aria-labelledby="profile-title">
      <header class="proposal-heading">
        <h1 id="profile-title">Completa tu perfil</h1>
        <p>Necesitamos estos datos para validar tu participación en Minka.</p>
      </header>
      <form class="proposal-form" [formGroup]="form" (ngSubmit)="submit()" [attr.aria-busy]="saving()">
        <fieldset>
          <legend>Datos personales</legend>
          <div class="form-columns">
            <div class="form-field">
              <label for="profile-names">Nombres</label>
              <input id="profile-names" formControlName="nombres" autocomplete="given-name" required />
            </div>
            <div class="form-field">
              <label for="profile-surnames">Apellidos</label>
              <input id="profile-surnames" formControlName="apellidos" autocomplete="family-name" required />
            </div>
            <div class="form-field">
              <label for="profile-birth">Fecha de nacimiento</label>
              <input id="profile-birth" type="date" formControlName="fecha_nacimiento" autocomplete="bday" required />
            </div>
            <div class="form-field">
              <label for="profile-neighborhood">Sector de residencia</label>
              <input id="profile-neighborhood" formControlName="sector_residencia" autocomplete="address-level3" required />
            </div>
          </div>
        </fieldset>
        @if (message()) {
          <p class="notice notice-error" role="alert">{{ message() }}</p>
        }
        <div class="form-actions">
          <button class="button-primary" type="submit" [disabled]="form.invalid || saving()">
            {{ saving() ? 'Guardando perfil…' : 'Guardar perfil' }}
          </button>
        </div>
      </form>
    </section>
  `,
  styles: `
    .form-columns { row-gap: 20px; }
    .form-columns .form-field { margin-bottom: 0; }
  `,
})
export class CompleteProfileComponent {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthSessionService);
  private readonly destroy = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);
  readonly form = this.fb.nonNullable.group({
    nombres: ['', [Validators.required, Validators.maxLength(120)]],
    apellidos: ['', [Validators.required, Validators.maxLength(120)]],
    fecha_nacimiento: ['', Validators.required],
    sector_residencia: ['', [Validators.required, Validators.maxLength(120)]],
  });
  readonly saving = signal(false);
  readonly message = signal('');

  submit(): void {
    if (this.form.invalid || this.saving()) return;
    this.saving.set(true);
    this.message.set('');
    this.http
      .patch<SesionActual>('/api/v1/profile/me', this.form.getRawValue())
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.saving.set(false)))
      .subscribe({
        next: (session) => {
          this.auth.updateSession(session);
          void this.router.navigate(['/mis-propuestas']);
        },
        error: (error: unknown) => this.message.set(
          error instanceof HttpErrorResponse && typeof error.error?.mensaje === 'string'
            ? error.error.mensaje : 'No se pudo guardar el perfil. Intenta nuevamente.',
        ),
      });
  }
}
