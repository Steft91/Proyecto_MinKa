import type { SolicitudReasignacion } from '@minka/contracts';

export const ESTADOS_REASIGNACION: Record<SolicitudReasignacion['estado'], string> = {
  pendiente: 'Pendiente de respuesta',
  aceptada: 'Aceptada',
  rechazada: 'Rechazada',
  aplicada: 'Aplicada',
};
