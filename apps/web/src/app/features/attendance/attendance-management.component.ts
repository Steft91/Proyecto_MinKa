import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { PanelAsistencia, ResultadoFinalizacion } from '@minka/contracts';
import * as QRCode from 'qrcode';
import { AttendanceApiService } from './attendance-api.service';

@Component({
  selector: 'app-attendance-management',
  imports: [DatePipe, ReactiveFormsModule, RouterLink],
  template: `
    <section class="proposal-page">
      <a class="back-link" [routerLink]="['/actividades', id, 'gestionar']">← Gestionar actividad</a>
      <header class="proposal-heading"><p class="eyebrow">Organización</p><h1>Asistencia y finalización</h1></header>
      @if (error()) { <div class="notice notice-error" role="alert">{{ error() }}</div> }
      @if (success()) { <div class="notice" role="status">{{ success() }}</div> }
      @if (loading()) { <p role="status">Cargando asistencia…</p> }
      @if (panel(); as current) {
        <section class="state-panel">
          <h2>{{ current.titulo }}</h2>
          <p>Horario: {{ current.inicio_previsto | date: 'd MMM y, HH:mm' : '-0500' }}–{{ current.fin_previsto | date: 'HH:mm' : '-0500' }} (Ecuador continental).</p>
          @if (!current.sesion && current.puede_iniciar) {
            <button class="button-primary" type="button" (click)="open()" [disabled]="saving()">Iniciar registro de asistencia</button>
          } @else if (!current.sesion) {
            <p>El registro se habilita cuando llegue la hora de inicio. Los hitos solo se aceptan durante el horario de la actividad.</p>
            <button class="button-text" type="button" (click)="reload()">Actualizar estado</button>
          } @else if (current.sesion.cerrada_en) {
            <p>Registro cerrado el {{ current.sesion.cerrada_en | date: 'd MMM y, HH:mm' : '-0500' }}.</p>
            @if (current.puede_cerrar) {
              <button class="button-primary" type="button" (click)="close()" [disabled]="saving()">Reprocesar cierre y reputación</button>
            }
          } @else {
            <p>Registro abierto desde {{ current.sesion.abierta_en | date: 'd MMM y, HH:mm' : '-0500' }}.</p>
            <div class="button-row">
              <button class="button-primary" type="button" (click)="issueQr('entrada')" [disabled]="saving()">Generar QR de entrada</button>
              <button class="button-primary" type="button" (click)="issueQr('salida')" [disabled]="saving()">Generar QR de salida</button>
            </div>
            @if (qr(); as activeQr) {
              <div class="state-panel">
                <h3>QR temporal de {{ activeQr.hito }}</h3>
                <img [src]="activeQr.image" alt="Código QR temporal de asistencia" width="240" height="240" />
                <p>Vence {{ activeQr.vence_en | date: 'HH:mm:ss' : '-0500' }}. Al generar otro QR del mismo hito, este queda revocado.</p>
                <p>El participante debe escanearlo desde Mis inscripciones con la ubicación del dispositivo habilitada.</p>
                <details><summary>Mostrar token para lectura manual</summary><code>{{ activeQr.token }}</code></details>
              </div>
            }
            <p>Cuando la actividad termine, completa y envía el reporte de finalización de abajo. Puedes finalizar antes de la hora prevista.</p>
          }
        </section>

        <section class="detail-description">
          <h2>Participantes inscritos</h2>
          @if (!current.participantes.length) {
            <p>No hay inscripciones activas. La persona de prueba debe inscribirse antes del inicio.</p>
          } @else {
            <ul>
              @for (person of current.participantes; track person.id_usuario) {
                <li><strong>{{ person.nombre }}</strong> · Entrada: {{ label(person.entrada) }} · Salida: {{ label(person.salida) }}
                  @if (person.resultado_finalizacion) { · Resultado {{ resultLabel(person.resultado_finalizacion) }} ({{ exceptionLabel(person.estado_finalizacion) }}) }
                </li>
              }
            </ul>
          }
        </section>

        @if (current.sesion && !current.sesion.cerrada_en) {
          <form class="proposal-form" [formGroup]="finalizationForm" (ngSubmit)="finalize(current)">
            <fieldset>
              <legend>Reporte de finalización de la actividad</legend>
              <p>Selecciona un resultado para cada participante. Puedes aplicar un resultado al grupo y ajustar casos individuales. El reporte se enviará a administración; la reputación se actualiza al aprobar cada caso.</p>
              <div class="form-field"><label for="group-result">Aplicar un resultado a todo el grupo</label>
                <div class="button-row">
                  <select id="group-result" #groupResult>
                    <option value="">Selecciona un resultado</option>
                    <option value="participacion_completa">Completó la actividad</option>
                    <option value="asistencia_sin_actividad">Asistió, pero no realizó la actividad (−2 puntos)</option>
                    <option value="inasistencia_confirmada">Inasistencia confirmada</option>
                  </select>
                  <button class="button-text" type="button" (click)="applyGroupResult(groupResult.value)">Aplicar a todos</button>
                </div>
              </div>
              <ul>
                @for (person of current.participantes; track person.id_usuario) {
                  <li class="form-field"><label [for]="'result-' + person.id_usuario">{{ person.nombre }}</label>
                    <select [id]="'result-' + person.id_usuario" [value]="outcomeFor(person.id_usuario)"
                      (change)="setOutcome(person.id_usuario, $any($event.target).value)">
                      <option value="">Selecciona el resultado</option>
                      <option value="participacion_completa">Completó la actividad</option>
                      <option value="asistencia_sin_actividad">Asistió, pero no realizó la actividad (−2 puntos)</option>
                      <option value="inasistencia_confirmada">Inasistencia confirmada</option>
                    </select>
                  </li>
                }
              </ul>
              <div class="form-field"><label for="final-witness">Testigo del cierre</label><input id="final-witness" maxlength="120" formControlName="testigo" /></div>
              <div class="form-field"><label for="final-evidence">Evidencia grupal de la actividad</label><textarea id="final-evidence" rows="3" maxlength="1200" formControlName="evidencia_grupal"></textarea><small>Describe el trabajo realizado y cómo se comprobó cada resultado. En los casos individuales, especifica el nombre y lo observado.</small></div>
              <button class="button-primary" type="submit" [disabled]="saving() || finalizationForm.invalid || !allOutcomesSelected(current.participantes)">Enviar reporte y finalizar ahora</button>
            </fieldset>
          </form>

          @if (current.participantes.length) {
          <form class="proposal-form" [formGroup]="form" (ngSubmit)="submit()">
            <fieldset>
              <legend>Registrar un hito con evidencia</legend>
              <p>Usa esta alternativa si cámara, QR o GPS no están disponibles. El registro queda pendiente hasta que administración revise la evidencia. No se guardan coordenadas en este flujo.</p>
              <div class="form-field"><label for="participant">Participante</label><select id="participant" formControlName="id_usuario">
                <option value="">Selecciona una inscripción activa</option>
                @for (person of current.participantes; track person.id_usuario) { <option [value]="person.id_usuario">{{ person.nombre }}</option> }
              </select></div>
              <div class="form-field"><label for="milestone">Hito</label><select id="milestone" formControlName="hito"><option value="entrada">Entrada</option><option value="salida">Salida</option></select></div>
              <div class="form-field"><label for="reason">Motivo de la excepción</label><textarea id="reason" rows="2" maxlength="500" formControlName="motivo"></textarea></div>
              <div class="form-field"><label for="witness">Testigo presente</label><input id="witness" maxlength="120" formControlName="testigo" /></div>
              <div class="form-field"><label for="evidence">Evidencia / observación verificable</label><textarea id="evidence" rows="3" maxlength="1200" formControlName="evidencia"></textarea><small>Describe qué se observó y cómo se confirmó el hito. No incluyas datos sensibles ni ubicación exacta.</small></div>
              <button class="button-primary" type="submit" [disabled]="saving() || form.invalid">Enviar a revisión administrativa</button>
            </fieldset>
          </form>
          }
        }
      }
    </section>
  `,
})
export class AttendanceManagementComponent {
  readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  private readonly api = inject(AttendanceApiService);
  private readonly fb = inject(FormBuilder);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly panel = signal<PanelAsistencia | null>(null);
  readonly qr = signal<{ image: string; token: string; hito: 'entrada' | 'salida'; vence_en: string } | null>(null);
  readonly outcomes = signal<Record<string, ResultadoFinalizacion>>({});
  readonly finalizationForm = this.fb.nonNullable.group({
    testigo: ['', [Validators.required, Validators.maxLength(120), Validators.pattern(/\S/)]],
    evidencia_grupal: ['', [Validators.required, Validators.maxLength(1200), Validators.pattern(/\S/)]],
  });
  readonly form = this.fb.nonNullable.group({
    id_usuario: ['', Validators.required],
    hito: ['entrada' as 'entrada' | 'salida', Validators.required],
    motivo: ['', [Validators.required, Validators.maxLength(500), Validators.pattern(/\S/)]],
    testigo: ['', [Validators.required, Validators.maxLength(120), Validators.pattern(/\S/)]],
    evidencia: ['', [Validators.required, Validators.maxLength(1200), Validators.pattern(/\S/)]],
  });
  constructor() { this.load(); }

  label(state: string) {
    return ({ sin_registro: 'sin registrar', pendiente: 'pendiente de revisión', aprobada: 'validada por administración', confirmada_qr: 'validada por QR y GPS', rechazada: 'rechazada' } as Record<string, string>)[state] ?? state;
  }
  resultLabel(result: ResultadoFinalizacion) {
    return ({ participacion_completa: 'participación completa', asistencia_sin_actividad: 'asistió sin realizar actividad', inasistencia_confirmada: 'inasistencia confirmada' } as Record<ResultadoFinalizacion, string>)[result];
  }
  exceptionLabel(state: string | null) {
    return ({ pendiente: 'pendiente de revisión', aprobada: 'aprobado por administración', rechazada: 'rechazado por administración' } as Record<string, string>)[state ?? ''] ?? 'sin estado';
  }
  issueQr(hito: 'entrada' | 'salida') {
    if (this.saving()) return;
    this.saving.set(true); this.error.set(''); this.success.set('');
    this.api.issueQr(this.id, hito).subscribe({
      next: (code) => {
        void QRCode.toDataURL(code.token, { width: 240, margin: 2, errorCorrectionLevel: 'M' })
          .then((image) => {
            this.saving.set(false);
            this.qr.set({ image, token: code.token, hito: code.hito, vence_en: code.vence_en });
            this.success.set(`QR de ${hito} generado; expira en un máximo de cinco minutos.`);
          })
          .catch(() => { this.saving.set(false); this.error.set('No se pudo dibujar el QR. Vuelve a generarlo.'); });
      },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.error.set(error.error?.mensaje ?? 'No se pudo generar el QR.'); },
    });
  }
  open() { this.run(this.api.open(this.id), 'Registro de asistencia iniciado.'); }
  close() { this.run(this.api.close(this.id), 'Registro cerrado. Las excepciones pendientes no aplican premios ni sanciones automáticamente.'); }
  reload() { this.load(); }
  applyGroupResult(value: string) {
    if (!this.isFinalizationResult(value)) return;
    const participants = this.panel()?.participantes ?? [];
    this.outcomes.set(Object.fromEntries(participants.map((person) => [person.id_usuario, value])));
  }
  setOutcome(userId: string, value: string) {
    if (!this.isFinalizationResult(value)) {
      this.outcomes.update((current) => { const next = { ...current }; delete next[userId]; return next; });
      return;
    }
    this.outcomes.update((current) => ({ ...current, [userId]: value }));
  }
  outcomeFor(userId: string) { return this.outcomes()[userId] ?? ''; }
  allOutcomesSelected(participants: PanelAsistencia['participantes']) {
    return participants.every((person) => this.isFinalizationResult(this.outcomes()[person.id_usuario]));
  }
  finalize(current: PanelAsistencia) {
    if (this.saving() || this.finalizationForm.invalid || !this.allOutcomesSelected(current.participantes)) return;
    const form = this.finalizationForm.getRawValue();
    const report = {
      testigo: form.testigo.trim(),
      evidencia_grupal: form.evidencia_grupal.trim(),
      resultados: current.participantes.map((person) => ({ id_usuario: person.id_usuario, resultado: this.outcomes()[person.id_usuario]! })),
    };
    this.run(this.api.finalize(this.id, report), 'Reporte enviado a administración y actividad finalizada. La reputación se actualizará al revisar cada resultado.');
  }
  private isFinalizationResult(value: string): value is ResultadoFinalizacion {
    return ['participacion_completa', 'asistencia_sin_actividad', 'inasistencia_confirmada'].includes(value);
  }
  submit() {
    if (this.form.invalid || this.saving()) return;
    const input = this.form.getRawValue();
    this.run(this.api.report(this.id, { ...input, motivo: input.motivo.trim(), testigo: input.testigo.trim(), evidencia: input.evidencia.trim() }), 'Hito enviado a revisión administrativa.');
  }
  private run(request: ReturnType<AttendanceApiService['open']>, message: string) {
    if (this.saving()) return;
    this.saving.set(true); this.error.set(''); this.success.set('');
    request.subscribe({
      next: () => { this.saving.set(false); this.success.set(message); this.form.reset({ id_usuario: '', hito: 'entrada', motivo: '', testigo: '', evidencia: '' }); this.finalizationForm.reset({ testigo: '', evidencia_grupal: '' }); this.outcomes.set({}); this.load(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.error.set(error.error?.mensaje ?? 'No se pudo guardar el registro.'); },
    });
  }
  private load() {
    this.loading.set(true); this.error.set('');
    this.api.panel(this.id).subscribe({
      next: (panel) => { this.panel.set(panel); this.loading.set(false); },
      error: (error: HttpErrorResponse) => { this.error.set(error.error?.mensaje ?? 'No se pudo cargar el panel.'); this.loading.set(false); },
    });
  }
}
