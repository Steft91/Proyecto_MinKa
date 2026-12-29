import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { LocationPickerComponent } from './location-picker.component';

describe('LocationPickerComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [LocationPickerComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('presenta La Mena 2 y el Campus Matriz ESPE como mapas independientes', () => {
    const fixture = TestBed.createComponent(LocationPickerComponent);
    fixture.detectChanges();
    http.expectOne('/api/v1/neighborhood').flush({
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [-78.56, -0.26],
            [-78.54, -0.26],
            [-78.54, -0.25],
            [-78.56, -0.25],
            [-78.56, -0.26],
          ],
        ],
        [
          [
            [-78.45, -0.32],
            [-78.44, -0.32],
            [-78.44, -0.31],
            [-78.45, -0.31],
            [-78.45, -0.32],
          ],
        ],
      ],
    });
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('svg.neighborhood')).toHaveLength(2);
    expect(root.textContent).toContain('La Mena 2');
    expect(root.textContent).toContain('Campus Matriz ESPE · Sangolquí');
  });

  it('emite coordenadas al seleccionar un mapa de zona', () => {
    const fixture = TestBed.createComponent(LocationPickerComponent);
    fixture.detectChanges();
    http.expectOne('/api/v1/neighborhood').flush({
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [-78.56, -0.26],
            [-78.54, -0.26],
            [-78.54, -0.25],
            [-78.56, -0.25],
            [-78.56, -0.26],
          ],
        ],
        [
          [
            [-78.45, -0.32],
            [-78.44, -0.32],
            [-78.44, -0.31],
            [-78.45, -0.31],
            [-78.45, -0.32],
          ],
        ],
      ],
    });
    fixture.detectChanges();
    const selected = vi.fn();
    fixture.componentInstance.selected.subscribe(selected);
    const svg = fixture.nativeElement.querySelector('svg') as SVGSVGElement;
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      top: 0,
      right: 100,
      bottom: 100,
      left: 0,
      toJSON: () => ({}),
    });
    svg.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 50 }));

    expect(selected).toHaveBeenCalledWith({ lat: -0.255, lng: -78.55 });
  });
});
