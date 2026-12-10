import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * Orden de Inventario (O.I.): punteo de canastillas madre. Puede ser de una orden de producción
 * (las canastillas de esa OP) o de una **bodega** (toda la existencia de la bodega: canastillas de
 * desposte y de acondicionamiento). Se abren en SIGPRO Web (07B Logística) o en escritorio.
 */
export const formatOI = (n: number) => `OI${n}`;
export const formatOP = (n: number) => `OP${n}`;
export const formatBodega = (b: BodegaResumen) => `${b.code} - ${b.nombre}`;

type StatusOI = 'activo' | 'inactivo' | 'facturado';

interface ClienteResumen {
  id: string;
  nit: string | null;
  concepto: string;
}

interface OpResumen {
  id: string;
  opNumber: number;
  processDate: string;
  cliente: ClienteResumen;
}

export interface BodegaResumen {
  id: string;
  code: number;
  nombre: string;
  cliente: ClienteResumen;
}

interface OrdenBase {
  id: string;
  oiNumber: number;
  status: StatusOI;
  /** O.I. por orden de producción (null cuando es por bodega). */
  productionOrder: OpResumen | null;
  /** O.I. por bodega (null cuando es por OP). */
  bodega: BodegaResumen | null;
  cliente: ClienteResumen | null;
  processDate: string | null;
}

const formatFechaCorta = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

/** Qué se puntea: "Bodega 30 - MEGATIENDA · 07/12/2026" u "OP3 · Proceso 07/12/2026". */
export function describirOrden(o: OrdenBase) {
  if (o.bodega) return `Bodega ${formatBodega(o.bodega)}${o.processDate ? ` · ${formatFechaCorta(o.processDate)}` : ''}`;
  if (o.productionOrder) return `${formatOP(o.productionOrder.opNumber)} · Proceso ${formatFechaCorta(o.productionOrder.processDate)}`;
  return '';
}

export interface OrdenPunteo extends OrdenBase {
  createdAt: string;
  creadaPor: string;
  canastillas: number;
  punteadas: number;
}

/** `salio`: dejó el inventario (DC u OT) después de crear la O.I.; no cuenta como faltante. */
export type EstadoCanastilla = 'punteada' | 'pendiente' | 'salio';

export interface CanastillaPunteo {
  id: string;
  canastillaId: string;
  /** Canastilla de desposte (OP) o de acondicionamiento (OC). */
  tipo: 'desposte' | 'acondicionamiento';
  /** OPn / OCn de la que salió la canastilla. */
  orden: string;
  codigo: string;
  canastillaNumero: number;
  productoCodigo: string;
  productoNombre: string;
  tienda: string;
  unds: number;
  netoKg: number;
  taraKg: number | null;
  brutoKg: number | null;
  /** Fecha de proceso de la OP/OC (F. EMPAQUE), AAAA-MM-DD. */
  fechaEmpaque: string | null;
  punteadaAt: string | null;
  punteadaPor?: string | null;
  estado: EstadoCanastilla;
  salida: string | null;
}

export interface PunteoDetalle extends OrdenBase {
  createdAt: string;
  closedAt: string | null;
  creadaPor: string | null;
  cerradaPor: string | null;
  items: CanastillaPunteo[];
}

const KEY = 'inventory-orders';

export function useOrdenesPunteo() {
  return useQuery({
    queryKey: [KEY, 'activas', 'punteo'],
    refetchInterval: 15_000,
    queryFn: async () =>
      (
        await api.get<{ data: OrdenPunteo[] }>('/inventory-orders', {
          params: { estado: 'activo', pageSize: 100 },
        })
      ).data.data,
  });
}

export function usePunteo(id: string) {
  return useQuery({
    queryKey: [KEY, 'detalle', id],
    refetchInterval: 10_000,
    queryFn: async () => (await api.get<PunteoDetalle>(`/inventory-orders/${id}`)).data,
  });
}

export function usePuntear(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (codigo: string) =>
      (
        await api.post<{ item: CanastillaPunteo; total: number; punteadas: number }>(`/inventory-orders/${id}/puntear`, {
          codigo,
        })
      ).data,
    // La fila se marca de inmediato; el refetch trae quién la punteó.
    onSuccess: ({ item }) => {
      qc.setQueryData<PunteoDetalle>([KEY, 'detalle', id], (prev) => {
        if (!prev) return prev;
        const existe = prev.items.some((i) => i.id === item.id);
        return {
          ...prev,
          items: existe ? prev.items.map((i) => (i.id === item.id ? { ...i, ...item } : i)) : [...prev.items, item],
        };
      });
    },
    // Solo se refresca la lista de órdenes; el detalle lo trae el sondeo (recargarlo en cada lectura frena el punteo).
    onSettled: () => qc.invalidateQueries({ queryKey: [KEY, 'activas'] }),
  });
}

export function useCerrarPunteo(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.patch<{ ok: boolean; faltantes: number }>(`/inventory-orders/${id}/cerrar`)).data,
    onSettled: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Pendientes arriba; luego las que salieron y al final las punteadas (la más reciente primero). */
export function ordenarParaPuntear(items: CanastillaPunteo[]) {
  const rango = { pendiente: 0, salio: 1, punteada: 2 } as const;
  return [...items].sort(
    (a, b) =>
      rango[a.estado] - rango[b.estado] ||
      (a.estado === 'punteada' ? (b.punteadaAt ?? '').localeCompare(a.punteadaAt ?? '') : 0) ||
      a.productoCodigo.localeCompare(b.productoCodigo, 'es', { numeric: true }) ||
      a.canastillaNumero - b.canastillaNumero,
  );
}

export interface ResumenPunteo {
  /** Canastillas que deben estar en inventario (punteadas + pendientes). */
  total: number;
  punteadas: number;
  faltan: number;
  salieron: number;
  kgTotal: number;
  kgPunteados: number;
  kgFaltan: number;
  porcentaje: number;
}

export function resumirPunteo(items: CanastillaPunteo[]): ResumenPunteo {
  const r = { total: 0, punteadas: 0, faltan: 0, salieron: 0, kgTotal: 0, kgPunteados: 0, kgFaltan: 0, porcentaje: 0 };
  for (const i of items) {
    if (i.estado === 'salio') {
      r.salieron += 1;
      continue;
    }
    r.total += 1;
    r.kgTotal += i.netoKg;
    if (i.estado === 'punteada') {
      r.punteadas += 1;
      r.kgPunteados += i.netoKg;
    } else {
      r.faltan += 1;
      r.kgFaltan += i.netoKg;
    }
  }
  r.porcentaje = r.total ? Math.floor((r.punteadas / r.total) * 100) : 0;
  return r;
}

export interface ProductoPunteo {
  codigo: string;
  nombre: string;
  total: number;
  punteadas: number;
  faltan: number;
  kgFaltan: number;
}

/** Avance por producto (sin las canastillas que ya salieron); primero los que tienen faltantes. */
export function punteoPorProducto(items: CanastillaPunteo[]): ProductoPunteo[] {
  const m = new Map<string, ProductoPunteo>();
  for (const i of items) {
    if (i.estado === 'salio') continue;
    const g = m.get(i.productoCodigo) ?? { codigo: i.productoCodigo, nombre: i.productoNombre, total: 0, punteadas: 0, faltan: 0, kgFaltan: 0 };
    g.total += 1;
    if (i.estado === 'punteada') g.punteadas += 1;
    else {
      g.faltan += 1;
      g.kgFaltan += i.netoKg;
    }
    m.set(i.productoCodigo, g);
  }
  return [...m.values()].sort(
    (a, b) => Number(b.faltan > 0) - Number(a.faltan > 0) || a.codigo.localeCompare(b.codigo, 'es', { numeric: true }),
  );
}
