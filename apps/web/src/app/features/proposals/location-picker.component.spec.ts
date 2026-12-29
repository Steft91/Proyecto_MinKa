import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { LocationPickerComponent } from './location-picker.component';

const menaRing = [
  [-78.56, -0.26],
  [-78.54, -0.26],
  [-78.54, -0.25],
  [-78.56, -0.25],
  [-78.56, -0.26],
];
const espeRing = [
  [-78.45, -0.32],
  [-78.44, -0.32],
  [-78.44, -0.31],
  [-78.45, -0.31],
  [-78.45, -0.32],
];
const thirdRing = [
  [-70.1, -1.1],
  [-70.0, -1.1],
  [-70.0, -1.0],
  [-70.1, -1.0],
  [-70.1, -1.1],
];
const twoAreas = {
  type: 'MultiPolygon',
  coordinates: [[menaRing], [espeRing]],
};
const threeAreas = {
  type: 'MultiPolygon',
  coordinates: [[menaRing], [espeRing], [thirdRing]],
};
const oneArea = { type: 'Polygon', coordinates: [menaRing] };
const verticalRing = [
  [-78.4, -0.2],
  [-78.4, -0.1],
  [-78.4, -0.2],
  [-78.4, -0.2],
];
const horizontalRing = [
  [-78.4, -0.2],
  [-78.3, -0.2],
  [-78.4, -0.2],
  [-78.4, -0.2],
];

function position(latitude: number, longitude: number): GeolocationPosition {
  return {
    coords: { latitude, longitude },
    timestamp: Date.now(),
  } as unknown as GeolocationPosition;
}

describe('LocationPickerComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [LocationPickerComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    http.verify();
  });

  function createWithGeometry(geometry: object) {
    const fixture = TestBed.createComponent(LocationPickerComponent);
    fixture.detectChanges();
    http.expectOne('/api/v1/neighborhood').flush(geometry);
    fixture.detectChanges();
    return fixture;
  }

  function mockBounds(svg: SVGSVGElement, width = 100, height = 100) {
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      width,
      height,
      top: 0,
      right: width,
      bottom: height,
      left: 0,
      toJSON: () => ({}),
    });
  }

  function mockGeolocation(
    getCurrentPosition?: Geolocation['getCurrentPosition'],
  ) {
    vi.stubGlobal('navigator', {
      geolocation: getCurrentPosition ? { getCurrentPosition } : undefined,
    });
  }

  it('presenta La Mena 2 y el Campus Matriz ESPE como mapas independientes', () => {
    const fixture = createWithGeometry(threeAreas);

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('svg.neighborhood')).toHaveLength(3);
    expect(root.textContent).toContain('La Mena 2');
    expect(root.textContent).toContain('Campus Matriz ESPE · Sangolquí');
    expect(root.textContent).toContain('Zona 3');
  });

  it('admite Polygon único y muestra el marcador solo cuando las coordenadas están en el encuadre', () => {
    const fixture = TestBed.createComponent(LocationPickerComponent);
    fixture.componentRef.setInput('latitude', -0.255);
    fixture.componentRef.setInput('longitude', -78.55);
    fixture.detectChanges();
    http.expectOne('/api/v1/neighborhood').flush(oneArea);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('svg.neighborhood')).toHaveLength(1);
    expect(root.querySelector('h3')?.textContent).toContain('La Mena 2');
    expect(root.querySelectorAll('circle')).toHaveLength(1);

    fixture.componentRef.setInput('latitude', -0.5);
    fixture.detectChanges();
    expect(root.querySelectorAll('circle')).toHaveLength(0);
  });

  it('emite coordenadas al seleccionar el mapa', () => {
    const fixture = createWithGeometry(twoAreas);
    const selected = vi.fn();
    fixture.componentInstance.selected.subscribe(selected);
    const svg = fixture.nativeElement.querySelector('svg') as SVGSVGElement;
    mockBounds(svg);
    svg.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        clientX: 50,
        clientY: 50,
      }),
    );

    expect(selected).toHaveBeenCalledWith({ lat: -0.255, lng: -78.55 });
  });

  it('ignora mapas vacíos o con extensión geográfica degenerada', () => {
    const fixture = createWithGeometry({
      type: 'MultiPolygon',
      coordinates: [[], [verticalRing], [horizontalRing]],
    });

    expect(
      (fixture.nativeElement as HTMLElement).querySelectorAll('svg.neighborhood'),
    ).toHaveLength(0);
  });

  it('ignora clics cuando el elemento no tiene dimensiones', () => {
    const fixture = createWithGeometry(oneArea);
    const selected = vi.fn();
    fixture.componentInstance.selected.subscribe(selected);
    const svg = fixture.nativeElement.querySelector('svg') as SVGSVGElement;
    mockBounds(svg, 0, 0);
    svg.dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 50 }),
    );

    expect(selected).not.toHaveBeenCalled();
  });

  it('muestra el error si no puede cargar las zonas', () => {
    const fixture = TestBed.createComponent(LocationPickerComponent);
    fixture.detectChanges();
    http
      .expectOne('/api/v1/neighborhood')
      .flush({}, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'No se pudo cargar el límite del barrio.',
    );
  });

  it('avisa si el navegador no ofrece geolocalización', () => {
    mockGeolocation();
    const fixture = createWithGeometry(oneArea);
    (fixture.nativeElement as HTMLElement)
      .querySelector('button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'El navegador no ofrece geolocalización.',
    );
  });

  it('usa la posición GPS y emite sus coordenadas', () => {
    const selected = vi.fn();
    mockGeolocation((success) => {
      success(position(-0.31537, -78.44509));
    });
    const fixture = createWithGeometry(oneArea);
    fixture.componentInstance.selected.subscribe(selected);
    (fixture.nativeElement as HTMLElement)
      .querySelector('button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();

    expect(selected).toHaveBeenCalledWith({ lat: -0.31537, lng: -78.44509 });
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Coordenadas seleccionadas.',
    );
  });

  it('muestra el error GPS si el navegador rechaza la ubicación', () => {
    mockGeolocation((_success, error) => {
      error?.({} as GeolocationPositionError);
    });
    const fixture = createWithGeometry(oneArea);
    (fixture.nativeElement as HTMLElement)
      .querySelector('button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'No pudimos obtener tu ubicación.',
    );
  });

  it('ignora la respuesta GPS si el componente ya se destruyó', () => {
    let success: PositionCallback | undefined;
    mockGeolocation((onSuccess) => {
      success = onSuccess;
    });
    const fixture = createWithGeometry(oneArea);
    const selected = vi.fn();
    fixture.componentInstance.selected.subscribe(selected);
    (fixture.nativeElement as HTMLElement)
      .querySelector('button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.destroy();
    success?.(position(-0.31537, -78.44509));

    expect(selected).not.toHaveBeenCalled();
  });

  it('ignora el error GPS si el componente ya se destruyó', () => {
    let failure: PositionErrorCallback | null | undefined;
    mockGeolocation((_onSuccess, onError) => {
      failure = onError;
    });
    const fixture = createWithGeometry(oneArea);
    (fixture.nativeElement as HTMLElement)
      .querySelector('button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.destroy();
    failure?.({} as GeolocationPositionError);
  });
});
