import { Routes } from '@angular/router';
import { requireAdministrator, requireCitizen, requireSession } from './features/identity/session.guard';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'actividades' },
  {
    path: 'iniciar-sesion',
    loadComponent: () =>
      import('./features/identity/sign-in.component').then((m) => m.SignInComponent),
  },
  {
    path: 'perfil/completar',
    canActivate: [requireSession],
    loadComponent: () =>
      import('./features/identity/complete-profile.component').then(
        (m) => m.CompleteProfileComponent,
      ),
  },
  {
    path: 'mis-reasignaciones',
    canActivate: [requireSession],
    loadComponent: () => import('./features/activity-changes/reassignment-requests.component')
      .then((m) => m.ReassignmentRequestsComponent),
  },
  {
    path: 'mis-inscripciones',
    canActivate: [requireCitizen],
    loadComponent: () => import('./features/registrations/my-registrations.component')
      .then((m) => m.MyRegistrationsComponent),
  },
  {
    path: 'notificaciones',
    canActivate: [requireSession],
    loadComponent: () =>
      import('./features/notifications/notifications-list.component').then(
        (m) => m.NotificationsListComponent,
      ),
  },
  {
    path: 'actividades',
    loadComponent: () =>
      import('./features/catalog/activity-catalog.component').then(
        (m) => m.ActivityCatalogComponent,
      ),
  },
  {
    path: 'actividades/:id/gestionar',
    canActivate: [requireSession],
    loadComponent: () =>
      import('./features/activity-changes/activity-changes.component').then((m) => m.ActivityChangesComponent),
  },
  {
    path: 'actividades/:id/asistencia',
    canActivate: [requireSession],
    loadComponent: () => import('./features/attendance/attendance-management.component')
      .then((m) => m.AttendanceManagementComponent),
  },
  {
    path: 'actividades/:id/asistencia/registrar',
    canActivate: [requireSession],
    loadComponent: () => import('./features/attendance/attendance-scan.component')
      .then((m) => m.AttendanceScanComponent),
  },
  {
    path: 'actividades/:id',
    loadComponent: () =>
      import('./features/catalog/activity-detail.component').then((m) => m.ActivityDetailComponent),
  },
  {
    path: 'propuestas/nueva',
    canActivate: [requireCitizen],
    loadComponent: () =>
      import('./features/proposals/proposal-form.component').then((m) => m.ProposalFormComponent),
  },
  {
    path: 'mis-propuestas',
    canActivate: [requireCitizen],
    loadComponent: () =>
      import('./features/proposals/my-proposals.component').then((m) => m.MyProposalsComponent),
  },
  {
    path: 'mis-propuestas/:id/editar',
    canActivate: [requireCitizen],
    loadComponent: () =>
      import('./features/proposals/proposal-form.component').then((m) => m.ProposalFormComponent),
  },
  {
    path: 'mis-propuestas/:id',
    canActivate: [requireSession],
    loadComponent: () =>
      import('./features/proposals/my-proposal-detail.component').then(
        (m) => m.MyProposalDetailComponent,
      ),
  },
  {
    path: 'administracion/propuestas',
    canActivate: [requireAdministrator],
    loadComponent: () =>
      import('./features/admin-review/admin-review-queue.component').then(
        (m) => m.AdminReviewQueueComponent,
      ),
  },
  {
    path: 'administracion/propuestas/:id',
    canActivate: [requireAdministrator],
    loadComponent: () =>
      import('./features/admin-review/review-detail.component').then(
        (m) => m.ReviewDetailComponent,
      ),
  },
  {
    path: 'administracion/asistencia',
    canActivate: [requireAdministrator],
    loadComponent: () => import('./features/attendance/admin-attendance.component')
      .then((m) => m.AdminAttendanceComponent),
  },
  { path: '**', redirectTo: 'actividades' },
];
