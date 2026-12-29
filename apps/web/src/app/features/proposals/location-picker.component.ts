import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

type Geometry = { type: 'Polygon'; coordinates: number[][][] } |
  { type: 'MultiPolygon'; coordinates: number[][][][] };
type Position = { lat: number; lng: number };

@Component({
  selector: 'app-location-picker',
  template: `
    <div class="form-field">
      <p class="form-help">Selecciona un punto en una de las dos zonas habilitadas, usa tu ubicación o ajusta las coordenadas.</p>
      @if (maps().length) {
        <div class="area-maps">
          @for (area of maps(); track area.label) {
            <section class="area-map">
              <h3>{{ area.label }}</h3>
              <svg class="neighborhood" viewBox="0 0 100 100" preserveAspectRatio="none"
                (click)="pick($event, area)" [attr.aria-label]="'Mapa esquemático de ' + area.label">
                <path [attr.d]="area.path" fill-rule="evenodd" />
                @if (marker(area); as pin) {
                  <circle [attr.cx]="pin.x" [attr.cy]="pin.y" r="2" />
                }
              </svg>
            </section>
          }
        </div>
        <p class="form-help">Los límites son provisionales; el contorno del Campus Matriz ESPE debe confirmarse antes de producción.</p>
      }
      <button class="button-text" type="button" (click)="geolocate()" [disabled]="locating()">Usar mi ubicación</button>
      @if (message()) { <p class="form-help" role="status">{{ message() }}</p> }
    </div>
  `,
  styles: `
    .area-maps { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); }
    .area-map h3 { margin: 0 0 8px; font-size: 1rem; }
    .neighborhood { display: block; width: 100%; height: clamp(150px, 32vw, 230px); background: #f4f6f1;
      border: 1px solid var(--border); border-radius: 8px; cursor: crosshair; }
    path { fill: #dbeee2; stroke: var(--green); stroke-width: 0.6; }
    circle { fill: #9c3528; stroke: white; stroke-width: 0.5; }
  `,
})
export class LocationPickerComponent {
  readonly latitude = input<number | null>(null);
  readonly longitude = input<number | null>(null);
  readonly selected = output<Position>();
  protected readonly maps = signal<Array<{ label: string; west: number; east: number; south: number; north: number; path: string }>>([]);
  protected readonly locating = signal(false);
  protected readonly message = signal('');
  private readonly destroy = inject(DestroyRef);

  constructor() {
    inject(HttpClient).get<Geometry>('/api/v1/neighborhood').pipe(takeUntilDestroyed()).subscribe({
      next: (geometry) => {
        const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
        const labels = polygons.length === 1 ? ['La Mena 2'] : ['La Mena 2', 'Campus Matriz ESPE · Sangolquí'];
        const maps = polygons.flatMap((rings, index) => {
          const points = rings.flat();
          if (!points.length) return [];
          const west = Math.min(...points.map(([lng]) => lng));
          const east = Math.max(...points.map(([lng]) => lng));
          const south = Math.min(...points.map(([, lat]) => lat));
          const north = Math.max(...points.map(([, lat]) => lat));
          if (west === east || south === north) return [];
          const path = rings.map((ring) => ring.map(([lng, lat], i) =>
            `${i === 0 ? 'M' : 'L'}${5 + 90 * (lng - west) / (east - west)},${5 + 90 * (north - lat) / (north - south)}`,
          ).join(' ') + ' Z').join(' ');
          return [{ label: labels[index] ?? `Zona ${index + 1}`, west, east, south, north, path }];
        });
        this.maps.set(maps);
      },
      error: () => this.message.set('No se pudo cargar el límite del barrio. Puedes usar GPS o ingresar las coordenadas.'),
    });
  }

  protected marker(area: { west: number; east: number; south: number; north: number }) {
    const lat = this.latitude();
    const lng = this.longitude();
    if (!area || lat === null || lng === null || lat < area.south || lat > area.north ||
        lng < area.west || lng > area.east) return null;
    return { x: 5 + 90 * (lng - area.west) / (area.east - area.west), y: 5 + 90 * (area.north - lat) / (area.north - area.south) };
  }

  protected pick(event: MouseEvent, area: { west: number; east: number; south: number; north: number }): void {
    const svg = event.currentTarget as SVGSVGElement;
    const bounds = svg.getBoundingClientRect();
    if (!area || !bounds.width || !bounds.height) return;
    const x = 100 * (event.clientX - bounds.left) / bounds.width;
    const y = 100 * (event.clientY - bounds.top) / bounds.height;
    this.choose(area.north - (y - 5) * (area.north - area.south) / 90,
      area.west + (x - 5) * (area.east - area.west) / 90);
  }

  protected geolocate(): void {
    if (!navigator.geolocation) {
      this.message.set('El navegador no ofrece geolocalización. Usa el mapa o las coordenadas.');
      return;
    }
    this.locating.set(true);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (this.destroy.destroyed) return;
      this.locating.set(false);
      this.choose(coords.latitude, coords.longitude);
    }, () => {
      if (this.destroy.destroyed) return;
      this.locating.set(false);
      this.message.set('No pudimos obtener tu ubicación. Revisa el permiso o elige un punto en el mapa.');
    }, { timeout: 8000 });
  }

  private choose(lat: number, lng: number): void {
    this.message.set('Coordenadas seleccionadas. El portal comprobará si están dentro de La Mena 2 o del Campus Matriz ESPE.');
    this.selected.emit({ lat: Number(lat.toFixed(7)), lng: Number(lng.toFixed(7)) });
  }
}
