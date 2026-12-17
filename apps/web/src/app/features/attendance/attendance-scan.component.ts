import { Component, ElementRef, OnDestroy, ViewChild, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AttendanceApiService } from './attendance-api.service';

type DetectedBarcode = { rawValue: string };
type BarcodeDetectorLike = { detect(source: HTMLVideoElement): Promise<DetectedBarcode[]> };
type BarcodeDetectorConstructor = new (options?: { formats: string[] }) => BarcodeDetectorLike;

@Component({
  selector: 'app-attendance-scan',
  imports: [RouterLink],
  template: `
    <section class="proposal-page">
      <a class="back-link" routerLink="/mis-inscripciones">← Mis inscripciones</a>
      <header class="proposal-heading"><p class="eyebrow">Asistencia</p><h1>Registrar con QR y GPS</h1></header>
      <p>Permite el acceso a la cámara y a la ubicación precisa. El registro requiere una inscripción activa, un QR vigente y estar dentro de 100 metros del lugar con precisión GPS de 50 metros o mejor.</p>
      @if (error()) { <div class="notice notice-error" role="alert">{{ error() }}</div> }
      @if (success()) { <div class="notice" role="status">{{ success() }}</div> }
      <section class="state-panel">
        <h2>Escanear código</h2>
        @if (cameraAvailable()) {
          <video #video autoplay playsinline muted width="360" height="270" aria-label="Vista de cámara para leer el QR"></video>
          <div class="button-row">
            @if (!cameraActive()) { <button class="button-primary" type="button" (click)="startCamera()" [disabled]="busy()">Activar cámara</button> }
            @if (cameraActive()) { <button class="button-text" type="button" (click)="stopCamera()">Detener cámara</button> }
          </div>
        } @else {
          <p>Este navegador no ofrece lectura QR por cámara. Puedes pegar el token del QR temporal y continuar con la validación GPS.</p>
        }
        <div class="form-field">
          <label for="qr-token">Token del QR (alternativa si la cámara no está disponible)</label>
          <input id="qr-token" #tokenInput type="text" autocomplete="off" maxlength="43" />
        </div>
        <button class="button-primary" type="button" (click)="submit(tokenInput.value)" [disabled]="busy()">{{ busy() ? 'Validando…' : 'Validar QR y GPS' }}</button>
      </section>
    </section>
  `,
})
export class AttendanceScanComponent implements OnDestroy {
  private readonly activityId = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  private readonly api = inject(AttendanceApiService);
  @ViewChild('video') private video?: ElementRef<HTMLVideoElement>;
  readonly error = signal('');
  readonly success = signal('');
  readonly busy = signal(false);
  readonly cameraActive = signal(false);
  readonly cameraAvailable = signal(typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia);
  private stream?: MediaStream;
  private detector?: BarcodeDetectorLike;
  private scanning = false;

  async startCamera() {
    this.error.set('');
    const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
    if (!Detector) {
      this.cameraAvailable.set(false);
      this.error.set('La lectura QR nativa no está disponible en este navegador. Pega el token del QR y permite el GPS.');
      return;
    }
    try {
      this.detector = new Detector({ formats: ['qr_code'] });
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (!this.video) return;
      this.video.nativeElement.srcObject = this.stream;
      await this.video.nativeElement.play();
      this.cameraActive.set(true);
      this.scanning = true;
      void this.scanFrame();
    } catch {
      this.error.set('No se pudo abrir la cámara. Revisa el permiso del navegador o utiliza el token y la ubicación manualmente.');
      this.stopCamera();
    }
  }

  async submit(token: string) {
    const cleanToken = token.trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(cleanToken)) {
      this.error.set('El token del QR está vacío o tiene un formato incorrecto.');
      return;
    }
    if (!navigator.geolocation) {
      this.stopCamera();
      this.error.set('El navegador no ofrece ubicación. Usa el registro excepcional con el organizador.');
      return;
    }
    this.busy.set(true); this.error.set(''); this.success.set('');
    navigator.geolocation.getCurrentPosition(
      (position) => this.api.scan(this.activityId, {
        token: cleanToken,
        latitud: position.coords.latitude,
        longitud: position.coords.longitude,
        precision_m: position.coords.accuracy,
      }).subscribe({
        next: (result) => {
          this.busy.set(false);
          this.success.set(`${result.hito === 'entrada' ? 'Entrada' : 'Salida'} registrada. Distancia calculada: ${result.distancia_m} m; precisión GPS: ${result.precision_m} m.`);
          this.stopCamera();
        },
        error: (error: HttpErrorResponse) => {
          this.busy.set(false);
          this.error.set(error.error?.mensaje ?? 'No se pudo validar el QR y la ubicación. Si no puedes resolverlo, solicita el registro excepcional al organizador.');
        },
      }),
      (error) => {
        this.busy.set(false);
        this.stopCamera();
        this.error.set(error.code === error.PERMISSION_DENIED
          ? 'Se necesita permiso de ubicación para validar el QR. Si no puedes habilitarlo, solicita el registro excepcional al organizador.'
          : 'No se pudo obtener una ubicación precisa. Activa el GPS y vuelve a intentar, o solicita el registro excepcional.');
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  }

  stopCamera() {
    this.scanning = false;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    this.cameraActive.set(false);
  }

  ngOnDestroy() { this.stopCamera(); }

  private async scanFrame() {
    if (!this.scanning || !this.video || !this.detector) return;
    try {
      const codes = await this.detector.detect(this.video.nativeElement);
      const token = codes.find((code) => /^[A-Za-z0-9_-]{43}$/.test(code.rawValue))?.rawValue;
      if (token) {
        this.scanning = false;
        const input = document.getElementById('qr-token') as HTMLInputElement | null;
        if (input) input.value = token;
        await this.submit(token);
        return;
      }
    } catch {
      this.error.set('No se pudo leer el QR; centra el código en la imagen o pega el token manualmente.');
    }
    if (this.scanning) window.setTimeout(() => void this.scanFrame(), 250);
  }
}
