import { DatePipe } from '@angular/common';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { NotificationsService } from './notifications.service';

@Component({
  selector: 'app-notifications-list',
  standalone: true,
  imports: [DatePipe],
  template: `
    <section class="proposal-page" aria-labelledby="notifications-title">
      <header class="my-proposals-heading">
        <div>
          <h1 id="notifications-title">Notificaciones</h1>
          @if (!loading() && !loadError()) {
            <p class="form-help unread-total" aria-live="polite">{{ unreadCount() }} sin leer</p>
          }
        </div>
        <button class="button-primary" type="button" (click)="reload()" [disabled]="loading()">
          Actualizar
        </button>
      </header>
      @if (actionError()) {
        <p class="notice notice-error" role="alert">{{ actionError() }}</p>
      }
      @if (loading()) {
        <div class="state-panel" role="status">
          <span class="loading-dot" aria-hidden="true"></span>
          <p>Cargando notificaciones…</p>
        </div>
      } @else if (loadError()) {
        <div class="state-panel">
          <p role="alert">{{ loadError() }}</p>
          <button class="button-text" type="button" (click)="reload()">Volver a intentar</button>
        </div>
      } @else if (!items().length) {
        <div class="state-panel">
          <h2>No tienes notificaciones</h2>
          <p>Aquí aparecerán los avisos sobre tus propuestas y actividades.</p>
        </div>
      } @else {
        <div class="proposal-list">
          @for (item of items(); track item.id) {
            <article class="proposal-list-item notification" [class.unread]="!item.leida">
              <div class="notification-content">
                @if (!item.leida) {
                  <span class="category-tag">Sin leer</span>
                }
                <h2>{{ item.titulo }}</h2>
                <p>{{ item.mensaje }}</p>
                <time class="form-help" [attr.datetime]="item.creadaEn">{{ item.creadaEn | date: 'medium' }}</time>
              </div>
              @if (!item.leida) {
                <button class="button-text" type="button" (click)="read(item.id)">Marcar como leída</button>
              }
            </article>
          }
        </div>
      }
    </section>
  `,
  styles: `
    .unread-total { margin: 8px 0 0; }
    .notification-content { min-width: 0; overflow-wrap: anywhere; }
    .notification h2 { margin-top: 0; }
    .notification.unread { border-inline-start: 4px solid var(--green); }
    .notification.unread h2 { margin-top: 10px; }
    .notification time { display: block; margin-top: 10px; }
    .notification button { flex-shrink: 0; text-align: start; }
    .state-panel p:last-child { margin-bottom: 0; }
  `,
})
export class NotificationsListComponent {
  private readonly service = inject(NotificationsService);
  private readonly destroy = inject(DestroyRef);
  readonly items = this.service.notifications;
  readonly loading = signal(false);
  readonly loadError = signal('');
  readonly actionError = signal('');

  readonly unreadCount = computed(() => this.items().filter((item) => !item.leida).length);

  ngOnInit(): void {
    this.reload();
  }

  reload(): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.loadError.set('');
    this.actionError.set('');
    this.service.loadMine().pipe(
      takeUntilDestroyed(this.destroy),
      finalize(() => this.loading.set(false)),
    ).subscribe({
      error: () => this.loadError.set('No se pudieron cargar las notificaciones.'),
    });
  }

  read(id: string): void {
    this.actionError.set('');
    this.service.markRead(id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      error: () => this.actionError.set('No se pudo marcar el aviso como leído.'),
    });
  }
}
