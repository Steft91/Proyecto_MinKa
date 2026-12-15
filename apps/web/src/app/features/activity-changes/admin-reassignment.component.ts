import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, input, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { PanelReasignacion } from '@minka/contracts';
import { finalize } from 'rxjs';
import { ActivityChangesApiService } from './activity-changes-api.service';
import { ESTADOS_REASIGNACION } from './reassignment-labels';

@Component({
  selector: 'app-admin-reassignment',
  imports: [ReactiveFormsModule],
  template: `
    <section class="proposal-form" aria-label="Reasignación administrativa">
      <fieldset><legend>Reasignar organizador</legend>
      @if (error()) { <p class="notice notice-error" role="alert">{{ error() }}</p> }
      @if (panel(); as current) {
        @if (current.solicitud; as request) {
          <p role="status">Estado de la solicitud: {{ labels[request.estado] }}</p>
          <p>{{ request.motivo }}</p>
          @if (request.estado === 'aceptada') {
            <button class="button-primary" (click)="execute(request.id_reasignacion)" [disabled]="busy()">
              Aplicar reasignación
            </button>
          }
        }
        @if (current.admite_solicitud) {
          @if (current.candidatos.length) {
            <form (ngSubmit)="propose()" [formGroup]="form">
              <div class="form-field">
                <label for="reassignment-candidate">Nuevo organizador</label>
                <select id="reassignment-candidate" formControlName="id_candidato">
                  <option value="">Selecciona una persona</option>
                  @for (candidate of current.candidatos; track candidate.id_usuario) {
                    <option [value]="candidate.id_usuario">{{ candidate.nombre }}</option>
                  }
                </select>
              </div>
              <div class="form-field">
                <label for="reassignment-reason">Motivo de reasignación</label>
                <textarea id="reassignment-reason" formControlName="motivo" maxlength="255"></textarea>
              </div>
              <button class="button-primary" [disabled]="busy() || form.invalid">Solicitar aceptación</button>
            </form>
          } @else {
            <p>No hay candidatos elegibles. La actividad conserva su organizador actual.</p>
          }
        } @else {
          <p class="form-help">{{ current.motivo_no_disponible ?? 'No hay una reasignación disponible.' }}</p>
        }
      }
      </fieldset>
    </section>
  `,
})
export class AdminReassignmentComponent implements OnInit {
  private readonly api = inject(ActivityChangesApiService);
  private readonly fb = inject(FormBuilder);
  readonly activityId = input.required<string>();
  readonly panel = signal<PanelReasignacion | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly labels = ESTADOS_REASIGNACION;
  readonly form = this.fb.nonNullable.group({
    id_candidato: ['', Validators.required],
    motivo: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(255)]],
  });

  ngOnInit(): void {
    this.load();
  }

  propose(): void {
    if (this.form.invalid || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.propose(this.activityId(), this.form.getRawValue())
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({ next: () => this.load(), error: (error: HttpErrorResponse) => this.fail(error) });
  }

  execute(id: string): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.execute(id).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => this.load(), error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  private load(): void {
    this.api.reassignmentPanel(this.activityId()).subscribe({
      next: (result) => this.panel.set(result),
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  private fail(error: HttpErrorResponse): void {
    this.error.set(error.error?.mensaje ?? 'No se pudo gestionar la reasignación.');
  }
}
