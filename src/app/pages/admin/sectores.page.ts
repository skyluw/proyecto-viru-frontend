import { DecimalPipe } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { finalize, forkJoin, switchMap } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { mensajeDeError } from '../../core/auth.interceptor';
import { CaudalSector, DispositivoEstado, Sector } from '../../core/models';
import { BarraSuperior } from '../../shared/barra-superior';

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Set', 'Oct', 'Nov', 'Dic'];

@Component({
  selector: 'app-sectores',
  imports: [BarraSuperior, DecimalPipe, FormsModule, ReactiveFormsModule, MatButtonModule, RouterLink],
  templateUrl: './sectores.page.html',
  styleUrl: './sectores.page.scss',
})
export class SectoresPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly destruir = inject(DestroyRef);
  readonly meses = MESES;
  readonly sectores = signal<Sector[]>([]);
  readonly seleccionado = signal<number | null>(null);
  readonly sector = computed(() => this.sectores().find((s) => s.id === this.seleccionado()));
  readonly dispositivos = signal<DispositivoEstado[]>([]);
  readonly estaciones = computed(() => this.dispositivos().filter((d) => d.tipo === 'ESTACION_METEO'));
  readonly canales = computed(() => this.dispositivos().filter((d) => d.tipo === 'CAUDALIMETRO_CANAL'));
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly confirmacion = signal<string | null>(null);
  readonly resultado = signal<CaudalSector | null>(null);
  readonly fechaMaxima = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima' })
    .format(new Date(Date.now() - 86_400_000));

  nuevo = '';
  fecha = this.fechaMaxima;
  simulada = false;

  readonly config = new FormGroup({
    eficiencia: new FormControl<number | null>(null, [
      Validators.required, Validators.min(0.0001), Validators.max(100),
    ]),
    horas: new FormControl<number | null>(24, [Validators.required, Validators.min(1), Validators.max(24)]),
    area: new FormControl<number | null>(null, [Validators.required, Validators.min(0.0001)]),
    estacionId: new FormControl<number | null>(null, Validators.required),
    cabeceraId: new FormControl<number | null>(null, Validators.required),
    latitud: new FormControl<number | null>(null, [Validators.required, Validators.min(-89), Validators.max(89)]),
    altitud: new FormControl<number | null>(null, [Validators.required, Validators.min(-500), Validators.max(9000)]),
    soloSimulacion: new FormControl(false, { nonNullable: true }),
    kc: new FormArray(MESES.map(() => new FormControl<number | null>(
      null, [Validators.required, Validators.min(0)],
    ))),
    areas: new FormArray(MESES.map(() => new FormControl<number | null>(null, Validators.min(0)))),
  });

  ngOnInit() {
    this.ocupado.set(true);
    forkJoin({ sectores: this.api.sectores(), dispositivos: this.api.estadoDispositivos() })
      .pipe(takeUntilDestroyed(this.destruir), finalize(() => this.ocupado.set(false)))
      .subscribe({
        next: ({ sectores, dispositivos }) => {
          this.dispositivos.set(dispositivos);
          this.sectores.set(sectores);
          this.elegir(sectores[0]?.id ?? null);
        },
        error: (err) => this.error.set(mensajeDeError(err)),
      });
  }

  elegir(id: number | null) {
    this.seleccionado.set(id);
    const sector = this.sector();
    this.config.reset({
      eficiencia: sector?.eficienciaRiego == null ? null : sector.eficienciaRiego * 100,
      horas: sector?.horasRiegoDiarias ?? 24,
      area: sector?.areaTotalHa,
      estacionId: sector?.estacionId,
      cabeceraId: sector?.cabeceraId,
      latitud: sector?.latitudMeteo,
      altitud: sector?.altitudMeteoM,
      soloSimulacion: sector?.soloSimulacion ?? false,
      kc: sector?.kcPonderadoMeses ?? MESES.map(() => null),
      areas: sector?.areasMensualesHa ?? MESES.map(() => null),
    });
    this.simulada = sector?.soloSimulacion ?? false;
    this.limpiarMensajes();
  }

  crear() {
    const nombre = this.nuevo.trim();
    if (!nombre || this.ocupado()) return;
    this.limpiarMensajes();
    this.ocupado.set(true);
    this.api.crearSector(nombre).pipe(
      switchMap(() => this.api.sectores()),
      takeUntilDestroyed(this.destruir),
      finalize(() => this.ocupado.set(false)),
    ).subscribe({
      next: (sectores) => {
        this.sectores.set(sectores);
        this.elegir(sectores.find((s) => s.nombre === nombre)?.id ?? null);
        this.confirmacion.set('Sector creado.');
        this.nuevo = '';
      },
      error: (err) => this.error.set(mensajeDeError(err)),
    });
  }

  guardar() {
    const sector = this.sector();
    if (!sector || this.ocupado()) return;
    this.limpiarMensajes();
    const datos = this.config.getRawValue();
    if (this.config.invalid || !Number.isInteger(datos.horas)) {
      this.config.markAllAsTouched();
      this.error.set('Completa los parámetros, los 12 coeficientes Kc y los dos sensores.');
      return;
    }
    const areas = datos.areas.filter((n) => n !== null);
    if (areas.length > 0 && (areas.length !== MESES.length || areas.some((ha) => ha > datos.area!))) {
      this.error.set('Carga las 12 áreas activas con valores dentro del área total.');
      return;
    }
    this.ocupado.set(true);
    this.api.configurarSector(sector.id, {
      eficienciaRiego: datos.eficiencia! / 100,
      horasRiegoDiarias: datos.horas!,
      areaTotalHa: datos.area!,
      kcPonderadoMeses: datos.kc.map((n) => n!),
      areasMensualesHa: areas.length > 0 ? areas : null,
      estacionId: datos.estacionId!,
      cabeceraId: datos.cabeceraId!,
      latitudMeteo: datos.latitud!,
      altitudMeteoM: datos.altitud!,
      soloSimulacion: datos.soloSimulacion,
    }).pipe(
      switchMap(() => this.api.sectores()),
      takeUntilDestroyed(this.destruir),
      finalize(() => this.ocupado.set(false)),
    ).subscribe({
      next: (sectores) => {
        this.sectores.set(sectores);
        this.elegir(sector.id);
        this.confirmacion.set('Configuración guardada.');
      },
      error: (err) => this.error.set(mensajeDeError(err)),
    });
  }

  consultar(calcular: boolean) {
    const sector = this.sector();
    if (!sector || !this.fecha || this.ocupado()) return;
    this.limpiarMensajes();
    this.ocupado.set(true);
    const peticion = calcular
      ? this.api.calcularSector(sector.id, this.fecha, this.simulada)
      : this.api.caudalSector(sector.id, this.fecha, this.simulada);
    peticion.pipe(
      takeUntilDestroyed(this.destruir),
      finalize(() => this.ocupado.set(false)),
    ).subscribe({
      next: (resultado) => this.resultado.set(resultado),
      error: (err) => this.error.set(mensajeDeError(err)),
    });
  }

  limpiarMensajes() {
    this.error.set(null);
    this.confirmacion.set(null);
    this.resultado.set(null);
  }
}
