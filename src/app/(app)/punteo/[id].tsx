import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Keyboard as RNKeyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { ArrowLeft, ChevronRight, CircleCheck, Keyboard, LoaderCircle, LockKeyhole, LogOut, ScanBarcode, TriangleAlert } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { kg } from '@/features/picking/api';
import { ScannerInput, type ScannerHandle } from '@/features/punteo/ScannerInput';
import {
  describirOrden,
  formatOI,
  ordenarParaPuntear,
  punteoPorProducto,
  resumirPunteo,
  useCerrarPunteo,
  usePuntear,
  usePunteo,
  type CanastillaPunteo,
  type ResumenPunteo,
} from '@/features/punteo/api';
import { errorMessage } from '@/lib/api';
import { colors, radius, shadow } from '@/lib/theme';

type Vista = 'punteo' | 'pendientes' | 'reporte';

type Lectura =
  | { estado: 'procesando'; codigo: string }
  | { estado: 'ok'; item: CanastillaPunteo }
  | { estado: 'repetida'; item: CanastillaPunteo }
  | { estado: 'error'; codigo: string; mensaje: string };

function vibrar(tipo: Haptics.NotificationFeedbackType) {
  if (Platform.OS !== 'web') void Haptics.notificationAsync(tipo);
}

export default function PunteoScreen() {
  const p = useLocalSearchParams<{ id: string }>();
  if (!p.id) return <Redirect href="/punteo" />;
  return <Punteo ordenId={p.id} />;
}

/** Punteo de una O.I.: se pistolean las canastillas y se ve cuáles faltan; desde el reporte se cierra. */
function Punteo({ ordenId }: { ordenId: string }) {
  const orden = usePunteo(ordenId);
  const puntear = usePuntear(ordenId);
  const cerrar = useCerrarPunteo(ordenId);

  const scanner = useRef<ScannerHandle>(null);
  const [teclado, setTeclado] = useState(false);
  const [lectura, setLectura] = useState<Lectura | null>(null);
  const [vista, setVista] = useState<Vista>('punteo');
  const vistaRef = useRef(vista);
  vistaRef.current = vista;
  // Mientras hay un diálogo abierto no se le roba el foco.
  const dialogoRef = useRef(false);
  const enPantallaRef = useRef(false);

  const o = orden.data;
  const activa = o?.status === 'activo';
  const activaRef = useRef(true);
  activaRef.current = !o || activa;
  // Punteos marcados al instante mientras el servidor confirma (codigo → hora).
  const [locales, setLocales] = useState<Record<string, string>>({});
  const localesRef = useRef(locales);
  const items = useMemo(
    () =>
      (o?.items ?? []).map((i) =>
        i.estado === 'pendiente' && locales[i.codigo] ? { ...i, estado: 'punteada' as const, punteadaAt: locales[i.codigo] } : i,
      ),
    [o, locales],
  );
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const resumen = useMemo(() => resumirPunteo(items), [items]);

  const enfocarScanner = useCallback(() => {
    setTimeout(() => {
      if (enPantallaRef.current && !dialogoRef.current && vistaRef.current === 'punteo') scanner.current?.focus();
    }, 150);
  }, []);

  // El lector (DataWedge en modo teclado) escribe en el campo enfocado: se mantiene el foco ahí.
  useFocusEffect(
    useCallback(() => {
      enPantallaRef.current = true;
      enfocarScanner();
      const id = setInterval(() => {
        if (!dialogoRef.current && vistaRef.current === 'punteo' && !scanner.current?.isFocused()) scanner.current?.focus();
      }, 800);
      return () => {
        enPantallaRef.current = false;
        clearInterval(id);
      };
    }, [enfocarScanner]),
  );

  function cambiarVista(v: Vista) {
    setVista(v);
    if (v === 'punteo') enfocarScanner();
    else RNKeyboard.dismiss();
  }

  function alternarTeclado() {
    const abrir = !teclado;
    setTeclado(abrir);
    if (!abrir) {
      RNKeyboard.dismiss();
    }
  }

  function marcarLocal(codigo: string, hora: string | null) {
    const next = { ...localesRef.current };
    if (hora) next[codigo] = hora;
    else delete next[codigo];
    localesRef.current = next;
    setLocales(next);
  }

  function fallo(codigo: string, err: unknown) {
    const mensaje = err instanceof Error && !('isAxiosError' in err) ? err.message : errorMessage(err, 'No se pudo puntear la etiqueta.');
    setLectura({ estado: 'error', codigo, mensaje });
    vibrar(Haptics.NotificationFeedbackType.Error);
  }

  async function procesar(codigo: string) {
    try {
      if (!activaRef.current) throw new Error('La orden de inventario ya no está activa.');
      const enLista = itemsRef.current.find((i) => i.codigo === codigo);
      if (enLista && (localesRef.current[codigo] || enLista.estado === 'punteada')) {
        // Ya estaba punteada: se muestra la misma etiqueta con el aviso, sin volver a marcarla.
        setLectura({ estado: 'repetida', item: enLista });
        vibrar(Haptics.NotificationFeedbackType.Warning);
        return;
      }
      if (enLista?.estado === 'pendiente') {
        // Canastilla de la lista: se marca ya y el servidor confirma en segundo plano.
        const hora = new Date().toISOString();
        marcarLocal(codigo, hora);
        setLectura({ estado: 'ok', item: { ...enLista, estado: 'punteada', punteadaAt: hora } });
        vibrar(Haptics.NotificationFeedbackType.Success);
        puntear.mutateAsync(codigo).catch((err: unknown) => {
          marcarLocal(codigo, null);
          fallo(codigo, err);
        });
        return;
      }
      setLectura({ estado: 'procesando', codigo });
      const { item } = await puntear.mutateAsync(codigo);
      setLectura({ estado: 'ok', item });
      vibrar(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      fallo(codigo, err);
    }
  }

  // Cada lectura se procesa de inmediato, sin esperar la respuesta de la anterior.
  function onScan(text: string) {
    const codigo = text.trim().toUpperCase();
    if (codigo) void procesar(codigo);
  }

  function confirmarCerrar() {
    dialogoRef.current = true;
    const liberar = () => {
      dialogoRef.current = false;
    };
    Alert.alert(
      'Cerrar punteo',
      `${resumen.punteadas} de ${resumen.total} canastillas punteadas (${resumen.porcentaje}%).` +
        (resumen.faltan
          ? `\n\nOJO: faltan ${resumen.faltan} canastilla(s) (${kg(resumen.kgFaltan)} kg). Quedarán registradas como faltantes.`
          : '\n\nTodas las canastillas están punteadas.'),
      [
        { text: 'Cancelar', style: 'cancel', onPress: liberar },
        {
          text: resumen.faltan ? 'Cerrar igual' : 'Cerrar',
          style: resumen.faltan ? 'destructive' : 'default',
          onPress: () => {
            liberar();
            cerrar.mutate(undefined, {
              onSuccess: (r) => {
                vibrar(Haptics.NotificationFeedbackType.Success);
                Alert.alert(
                  'Punteo cerrado',
                  `${o ? formatOI(o.oiNumber) : 'La orden'} quedó cerrada${r.faltantes ? ` con ${r.faltantes} canastilla(s) faltante(s)` : ' sin faltantes'}.`,
                  [{ text: 'OK', onPress: () => router.back() }],
                  { cancelable: false },
                );
              },
              onError: (err) => Alert.alert('No se pudo cerrar', errorMessage(err, 'Intenta de nuevo.')),
            });
          },
        },
      ],
      { cancelable: true, onDismiss: liberar },
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.orden}>
        <View style={styles.numero}>
          <Text style={styles.numeroText}>{o ? formatOI(o.oiNumber) : '…'}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.cliente} numberOfLines={1}>
            {o?.cliente?.concepto ?? (orden.isError ? 'Error' : 'Cargando…')}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {o ? describirOrden(o) : ''}
          </Text>
        </View>
        {o && (
          <View style={[styles.estado, activa ? styles.estadoCurso : styles.estadoCerrado]}>
            <Text style={[styles.estadoText, { color: activa ? colors.amber : '#15803D' }]}>{activa ? 'En punteo' : 'Cerrada'}</Text>
          </View>
        )}
      </View>

      <Progreso resumen={resumen} />

      <View style={styles.tabs}>
        {(['punteo', 'pendientes', 'reporte'] as const).map((v) => (
          <Pressable key={v} onPress={() => cambiarVista(v)} style={[styles.tab, vista === v && styles.tabActivo]}>
            <Text style={[styles.tabText, vista === v && styles.tabTextActivo]} numberOfLines={2}>
              {v === 'punteo' ? 'Punteo' : v === 'pendientes' ? `Etiquetas pendientes (${resumen.faltan})` : 'Reporte'}
            </Text>
          </Pressable>
        ))}
      </View>

      {vista === 'punteo' ? (
        <>
          {o && !activa ? (
            <View style={[styles.scan, styles.scanCerrado]}>
              <LockKeyhole size={22} color={colors.mutedForeground} />
              <View style={{ flex: 1, paddingVertical: 6 }}>
                <Text style={[styles.scanTitle, { color: colors.foreground }]}>Orden cerrada</Text>
                <Text style={styles.meta}>Ya no se pueden puntear canastillas.</Text>
              </View>
            </View>
          ) : (
            <View style={styles.scan}>
              <ScanBarcode size={24} color={colors.primary} />
              {/* Recibe lo que envía el lector (DataWedge en modo teclado, con Enter al final). */}
              <ScannerInput
                ref={scanner}
                onScan={onScan}
                onBlur={() => {
                  if (!dialogoRef.current && vistaRef.current === 'punteo') enfocarScanner();
                }}
                showKeyboard={teclado}
                style={styles.scanInput}
              />
              <Pressable
                onPress={alternarTeclado}
                style={[styles.iconBtn, teclado && { backgroundColor: colors.primarySoft }]}
                accessibilityLabel={teclado ? 'Ocultar teclado' : 'Digitar código'}
              >
                <Keyboard size={22} color={teclado ? colors.primary : colors.mutedForeground} />
              </Pressable>
            </View>
          )}

          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 12 }} keyboardShouldPersistTaps="handled">
            {lectura ? (
              <Resultado lectura={lectura} />
            ) : (
              <View style={styles.esperando}>
                <ScanBarcode size={40} color={colors.border} />
                <Text style={styles.esperandoText}>
                  {orden.isLoading
                    ? 'Cargando la orden…'
                    : orden.isError
                      ? errorMessage(orden.error, 'No se pudo cargar la orden.')
                      : 'Pistolea una canastilla. Aquí aparece su etiqueta al puntearla; las que faltan están en Etiquetas pendientes.'}
                </Text>
              </View>
            )}
          </ScrollView>
        </>
      ) : vista === 'pendientes' ? (
        <Pendientes items={items} resumen={resumen} cargando={orden.isLoading} />
      ) : (
        <Reporte
          items={items}
          resumen={resumen}
          activa={!!activa}
          creadaPor={o?.creadaPor ?? null}
          cerradaPor={o?.cerradaPor ?? null}
          cerrando={cerrar.isPending}
          onCerrar={confirmarCerrar}
        />
      )}
    </View>
  );
}

function Progreso({ resumen }: { resumen: ResumenPunteo }) {
  const completo = resumen.total > 0 && resumen.faltan === 0;
  const color = completo ? colors.success : colors.primary;
  return (
    <View style={[styles.progreso, completo && { borderColor: colors.green200, backgroundColor: colors.green50 }]}>
      <View style={styles.totales}>
        <Total label="Total" valor={resumen.total} />
        <Total label="Punteadas" valor={resumen.punteadas} color={colors.success} />
        <Total label="Faltan" valor={resumen.faltan} color={resumen.faltan ? colors.destructive : colors.success} />
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[styles.pct, { color }]}>{resumen.porcentaje}%</Text>
        </View>
      </View>
      <View style={styles.barra}>
        <View style={[styles.barraLlena, { width: `${resumen.porcentaje}%`, backgroundColor: color }]} />
      </View>
    </View>
  );
}

function Total({ label, valor, color }: { label: string; valor: number | string; color?: string }) {
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={styles.totalLabel} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.totalValor, color ? { color } : null]} numberOfLines={1} adjustsFontSizeToFit>
        {valor}
      </Text>
    </View>
  );
}

const FilaCanastilla = memo(function FilaCanastilla({ item }: { item: CanastillaPunteo }) {
  const punteada = item.estado === 'punteada';
  const salio = item.estado === 'salio';
  return (
    <View style={[styles.fila, punteada && styles.filaPunteada, salio && styles.filaSalio]}>
      {punteada ? (
        <CircleCheck size={20} color={colors.success} />
      ) : (
        <View style={[styles.punto, salio && { borderColor: colors.border, backgroundColor: colors.muted }]} />
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.producto, salio && { color: colors.mutedForeground }]} numberOfLines={1}>
          {item.productoNombre}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {item.codigo} · #{item.canastillaNumero} · {item.unds} und · {item.tienda}
        </Text>
      </View>
      {salio ? (
        <View style={styles.salio}>
          <Text style={styles.salioText}>Salió {item.salida}</Text>
        </View>
      ) : (
        <Text style={[styles.kg, punteada && { color: '#15803D' }]}>{kg(item.netoKg)}</Text>
      )}
    </View>
  );
});

function Resultado({ lectura }: { lectura: Lectura }) {
  if (lectura.estado === 'procesando') {
    return (
      <View style={[styles.resultado, { borderColor: colors.border }]}>
        <LoaderCircle size={20} color={colors.mutedForeground} />
        <Text style={styles.resultadoText}>Validando {lectura.codigo}…</Text>
      </View>
    );
  }
  if (lectura.estado === 'error') {
    return (
      <View style={[styles.resultado, { borderColor: colors.red200, backgroundColor: '#FEF2F2' }]}>
        <TriangleAlert size={22} color={colors.red700} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.resultadoTitle, { color: colors.red700 }]}>{lectura.codigo}</Text>
          <Text style={[styles.resultadoText, { color: colors.red700 }]}>{lectura.mensaje}</Text>
        </View>
      </View>
    );
  }
  const repetida = lectura.estado === 'repetida';
  const { item } = lectura;
  return (
    <View style={{ gap: 10 }}>
      <View
        style={[
          styles.resultado,
          repetida ? { borderColor: '#FDE68A', backgroundColor: '#FFFBEB' } : { borderColor: colors.green200, backgroundColor: colors.green50 },
        ]}
      >
        {repetida ? <TriangleAlert size={22} color={colors.amber} /> : <CircleCheck size={22} color={colors.success} />}
        <View style={{ flex: 1 }}>
          <Text style={[styles.resultadoTitle, { color: repetida ? colors.amber : '#15803D' }]}>
            {repetida ? 'Esta canastilla ya fue punteada' : 'Canastilla punteada'}
          </Text>
          <Text style={[styles.resultadoText, { color: repetida ? colors.amber : '#15803D' }]}>
            {repetida
              ? `${item.codigo}${item.punteadaAt ? ` · ${hora(item.punteadaAt)}` : ''}${item.punteadaPor ? ` · ${item.punteadaPor}` : ''}`
              : `${item.codigo} · ${hora(item.punteadaAt ?? new Date().toISOString())}`}
          </Text>
        </View>
      </View>
      <Etiqueta item={item} atenuada={repetida} />
    </View>
  );
}

const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
const fechaCorta = (iso: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');

/** Réplica de la etiqueta 6×6 que lleva la canastilla, con lo que el sistema sabe de ella. */
function Etiqueta({ item, atenuada }: { item: CanastillaPunteo; atenuada?: boolean }) {
  const [tiendaCodigo, ...resto] = item.tienda.split(' - ');
  const tiendaNombre = resto.join(' - ');
  return (
    <View style={[styles.etiqueta, atenuada && { opacity: 0.75 }]}>
      <View style={styles.etqFila}>
        <View style={[styles.etqCelda, { flex: 1 }]}>
          <Text style={styles.etqLabel}>Dep. / Tienda</Text>
          <Text style={styles.etqGrande} numberOfLines={1} adjustsFontSizeToFit>
            {tiendaCodigo}
          </Text>
        </View>
        <View style={[styles.etqCelda, styles.etqUltima, { flex: 2.2, justifyContent: 'center' }]}>
          <Text style={styles.etqMediano} numberOfLines={2} adjustsFontSizeToFit>
            {tiendaNombre.toUpperCase()}
          </Text>
        </View>
      </View>

      <View style={styles.etqBloque}>
        <Text style={styles.etqProducto} numberOfLines={2} adjustsFontSizeToFit>
          {item.productoNombre.toUpperCase()}
        </Text>
      </View>

      <View style={styles.etqFila}>
        <View style={[styles.etqCelda, { flex: 1 }]}>
          <Text style={styles.etqLabel}>Lote</Text>
          <Text style={styles.etqMediano}>{item.orden}</Text>
        </View>
        <View style={[styles.etqCelda, styles.etqUltima, { flex: 2, alignItems: 'center' }]}>
          <Text style={styles.etqLabel}>Peso neto</Text>
          <Text style={styles.etqGrande}>{item.netoKg.toFixed(2)} kg</Text>
        </View>
      </View>

      <View style={styles.etqBloque}>
        <Text style={styles.etqChico} numberOfLines={1} adjustsFontSizeToFit>
          REF. {item.productoCodigo || '---'} | CANAST. {item.canastillaNumero} | UND {item.unds}
          {item.taraKg != null ? ` | TARA ${item.taraKg.toFixed(2)} kg` : ''}
          {item.brutoKg != null ? ` | BRUTO ${item.brutoKg.toFixed(2)} kg` : ''}
        </Text>
      </View>

      <View style={styles.etqFila}>
        <View style={[styles.etqCelda, { flex: 1 }]}>
          <Text style={styles.etqLabel}>F. empaque</Text>
          <Text style={styles.etqChico}>{fechaCorta(item.fechaEmpaque)}</Text>
        </View>
        <View style={[styles.etqCelda, styles.etqUltima, { flex: 1 }]}>
          <Text style={styles.etqLabel}>Tipo</Text>
          <Text style={styles.etqChico}>{item.tipo === 'desposte' ? 'Desposte' : 'Acondicionamiento'}</Text>
        </View>
      </View>

      <View style={[styles.etqFila, { alignItems: 'center', borderBottomWidth: 0 }]}>
        <View style={[styles.etqCelda, { flex: 1, alignItems: 'center' }]}>
          <Barras codigo={item.codigo} />
          <Text style={styles.etqCodigo}>{item.codigo}</Text>
        </View>
        <View style={[styles.etqCelda, styles.etqUltima, { width: 92, alignItems: 'center' }]}>
          <Text style={styles.etqLabel}>Origen</Text>
          <Text style={styles.etqMediano}>BOVINO</Text>
        </View>
      </View>
    </View>
  );
}

/** Barras decorativas derivadas de los dígitos del código (ilustración, no un Code 128 legible). */
function Barras({ codigo }: { codigo: string }) {
  const anchos = codigo.split('').flatMap((d) => {
    const n = Number(d);
    return [1 + (n % 3), 1 + ((n >> 1) % 2)];
  });
  return (
    <View style={styles.barras}>
      {anchos.map((w, i) => (
        <View key={i} style={{ width: w, height: 34, backgroundColor: i % 2 === 0 ? '#111' : 'transparent', marginRight: 1 }} />
      ))}
    </View>
  );
}

/**
 * Etiquetas pendientes: tabla de las canastillas que faltan por puntear (código de barras, producto,
 * lote, unidades y peso); al tocar el código se ve la vista previa de su etiqueta. No incluye las
 * que salieron ni las eliminadas (no se cuentan).
 */
function Pendientes({ items, resumen, cargando }: { items: CanastillaPunteo[]; resumen: ResumenPunteo; cargando: boolean }) {
  const pendientes = useMemo(() => ordenarParaPuntear(items).filter((i) => i.estado === 'pendiente'), [items]);
  const [vistaPrevia, setVistaPrevia] = useState<CanastillaPunteo | null>(null);
  return (
    <>
      <View style={styles.pendientesHeader}>
        <Text style={styles.pendientesTitulo}>
          {pendientes.length} etiqueta(s) pendiente(s) · {kg(resumen.kgFaltan)} kg
        </Text>
        <Text style={styles.meta}>Toca el código de barras para ver la etiqueta.</Text>
      </View>
      <View style={styles.listaBox}>
        <View style={[styles.tablaFila, styles.tablaEncabezado]}>
          <Text style={[styles.encabezadoText, styles.colNo]}>No.</Text>
          <Text style={[styles.encabezadoText, { flex: 1 }]}>Barcode / Producto</Text>
          <Text style={[styles.encabezadoText, styles.colLote]}>Lote</Text>
          <Text style={[styles.encabezadoText, styles.colUnd]}>Und</Text>
          <Text style={[styles.encabezadoText, styles.colKg]}>Kg</Text>
        </View>
        <FlatList
          data={pendientes}
          keyExtractor={(i) => i.id}
          contentContainerStyle={{ paddingBottom: 12 }}
          ListEmptyComponent={
            <View style={styles.esperando}>
              <CircleCheck size={40} color={colors.success} />
              <Text style={styles.esperandoText}>{cargando ? 'Cargando la orden…' : 'No falta ninguna etiqueta por puntear.'}</Text>
            </View>
          }
          initialNumToRender={16}
          maxToRenderPerBatch={20}
          windowSize={7}
          removeClippedSubviews
          renderItem={({ item, index }) => (
            <View style={styles.tablaFila}>
              <Text style={[styles.tablaCelda, styles.colNo, { color: colors.mutedForeground }]}>{index + 1}</Text>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Pressable onPress={() => setVistaPrevia(item)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Ver la etiqueta ${item.codigo}`}>
                  <Text style={styles.tablaBarcode} numberOfLines={1}>
                    {item.codigo}
                  </Text>
                </Pressable>
                <Text style={styles.tablaProducto} numberOfLines={1}>
                  {item.productoCodigo} {item.productoNombre}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  Canast. {item.canastillaNumero} · {item.tienda}
                </Text>
              </View>
              <Text style={[styles.tablaCelda, styles.colLote]}>{item.orden}</Text>
              <Text style={[styles.tablaCelda, styles.colUnd]}>{item.unds}</Text>
              <Text style={[styles.tablaCelda, styles.colKg, { fontWeight: '700' }]}>{kg(item.netoKg)}</Text>
            </View>
          )}
        />
      </View>

      <Modal visible={!!vistaPrevia} transparent animationType="fade" onRequestClose={() => setVistaPrevia(null)}>
        <Pressable style={styles.modalFondo} onPress={() => setVistaPrevia(null)}>
          <Pressable style={styles.modalCaja} onPress={() => {}}>
            <ScrollView contentContainerStyle={{ gap: 12 }}>
              <Text style={styles.modalTitulo}>Etiqueta {vistaPrevia?.codigo}</Text>
              {vistaPrevia && <Etiqueta item={vistaPrevia} />}
              <Button title="Cerrar" variant="primary" onPress={() => setVistaPrevia(null)} />
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

type FilaReporte = { tipo: 'seccion'; id: string; titulo: string } | { tipo: 'vacio'; id: string; texto: string } | { tipo: 'canastilla'; id: string; item: CanastillaPunteo };

function Reporte({
  items,
  resumen,
  activa,
  creadaPor,
  cerradaPor,
  cerrando,
  onCerrar,
}: {
  items: CanastillaPunteo[];
  resumen: ResumenPunteo;
  activa: boolean;
  creadaPor: string | null;
  cerradaPor: string | null;
  cerrando: boolean;
  onCerrar: () => void;
}) {
  const porProducto = useMemo(() => punteoPorProducto(items), [items]);
  const [productoSeleccionado, setProductoSeleccionado] = useState<{ codigo: string; nombre: string } | null>(null);
  const canastillasProducto = useMemo(
    () => productoSeleccionado ? ordenarParaPuntear(items.filter((i) => i.productoCodigo === productoSeleccionado.codigo)) : [],
    [items, productoSeleccionado],
  );
  const resumenProducto = useMemo(() => resumirPunteo(canastillasProducto), [canastillasProducto]);
  // Las canastillas van en una lista virtualizada: con cientos de faltantes, dibujarlas todas de
  // una vez (ScrollView + map) tardaba varios segundos al abrir la pestaña.
  const filas = useMemo<FilaReporte[]>(() => {
    const faltantes = ordenarParaPuntear(items).filter((i) => i.estado === 'pendiente');
    const salieron = items.filter((i) => i.estado === 'salio');
    const out: FilaReporte[] = [{ tipo: 'seccion', id: 'faltantes', titulo: `Canastillas faltantes (${faltantes.length})` }];
    if (faltantes.length) out.push(...faltantes.map((i) => ({ tipo: 'canastilla' as const, id: i.id, item: i })));
    else out.push({ tipo: 'vacio', id: 'sin-faltantes', texto: resumen.total ? 'No falta ninguna canastilla.' : 'Sin canastillas.' });
    if (salieron.length) {
      out.push({ tipo: 'seccion', id: 'salieron', titulo: `Salieron del inventario (${salieron.length})` });
      out.push(...salieron.map((i) => ({ tipo: 'canastilla' as const, id: `salio-${i.id}`, item: i })));
    }
    return out;
  }, [items, resumen.total]);

  const encabezado = (
    <>
      <Seccion titulo="Resumen" />
      <Dato label="Canastillas esperadas" valor={`${resumen.total}`} />
      <Dato label="Punteadas" valor={`${resumen.punteadas}`} color={colors.success} />
      <Dato label="Faltan por puntear" valor={`${resumen.faltan}`} color={resumen.faltan ? colors.destructive : colors.success} />
      {resumen.salieron > 0 && <Dato label="Salieron (despacho / traslado)" valor={`${resumen.salieron}`} />}
      <Dato label="Kg esperados" valor={kg(resumen.kgTotal)} />
      <Dato label="Kg punteados" valor={kg(resumen.kgPunteados)} color={colors.success} />
      <Dato label="Kg faltantes" valor={kg(resumen.kgFaltan)} color={resumen.kgFaltan ? colors.destructive : undefined} />
      {creadaPor && <Dato label="Creada por" valor={creadaPor} />}
      {cerradaPor && <Dato label="Cerrada por" valor={cerradaPor} />}

      <Seccion titulo={`Por producto (${porProducto.length})`} />
      {porProducto.map((g) => (
        <Pressable
          key={g.codigo}
          style={({ pressed }) => [styles.fila, !g.faltan && styles.filaPunteada, pressed && { opacity: 0.7 }]}
          onPress={() => setProductoSeleccionado({ codigo: g.codigo, nombre: g.nombre })}
          accessibilityRole="button"
          accessibilityLabel={`Ver canastillas de ${g.nombre}, ${g.punteadas} de ${g.total} punteadas`}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.producto} numberOfLines={1}>
              {g.nombre}
            </Text>
            <Text style={styles.meta}>
              {g.codigo}
              {g.faltan ? ` · Faltan ${g.faltan} (${kg(g.kgFaltan)} kg)` : ' · Completo'}
            </Text>
          </View>
          <Text style={[styles.kg, { color: g.faltan ? colors.foreground : '#15803D' }]}>
            {g.punteadas}/{g.total}
          </Text>
          <ChevronRight size={20} color={colors.mutedForeground} />
        </Pressable>
      ))}
    </>
  );

  return (
    <>
      <FlatList
        style={styles.listaBox}
        contentContainerStyle={{ paddingBottom: 12 }}
        data={filas}
        keyExtractor={(f) => f.id}
        ListHeaderComponent={encabezado}
        initialNumToRender={12}
        maxToRenderPerBatch={16}
        windowSize={7}
        removeClippedSubviews
        renderItem={({ item: f }) =>
          f.tipo === 'seccion' ? <Seccion titulo={f.titulo} /> : f.tipo === 'vacio' ? <Text style={styles.vacio}>{f.texto}</Text> : <FilaCanastilla item={f.item} />
        }
      />

      {activa && (
        <Button
          title="Cerrar punteo"
          icon={LogOut}
          variant={resumen.faltan ? 'danger' : 'primary'}
          onPress={onCerrar}
          loading={cerrando}
        />
      )}
      <Modal visible={!!productoSeleccionado} transparent animationType="slide" onRequestClose={() => setProductoSeleccionado(null)}>
        <View style={styles.modalFondo}>
          <View style={styles.detalleProducto}>
            <View style={styles.detalleCabecera}>
              <Pressable
                onPress={() => setProductoSeleccionado(null)}
                style={styles.detalleVolver}
                accessibilityRole="button"
                accessibilityLabel="Volver al reporte"
              >
                <ArrowLeft size={22} color={colors.primary} />
                <Text style={styles.detalleVolverText}>Volver</Text>
              </Pressable>
              <Text style={styles.detalleTitulo}>Canastillas del producto</Text>
              <Text style={styles.detalleNombre}>{productoSeleccionado?.nombre}</Text>
              <Text style={styles.meta}>Código {productoSeleccionado?.codigo}</Text>
              <View style={styles.detalleResumen}>
                <Text style={[styles.detalleResumenText, { color: colors.success }]}>{resumenProducto.punteadas} punteadas</Text>
                <Text style={[styles.detalleResumenText, { color: colors.amber }]}>{resumenProducto.faltan} pendientes</Text>
                {resumenProducto.salieron > 0 && <Text style={styles.detalleResumenText}>{resumenProducto.salieron} salieron</Text>}
              </View>
              {resumenProducto.salieron > 0 && <Text style={styles.meta}>Las canastillas que salieron no cuentan en el avance.</Text>}
            </View>
            <FlatList
              data={canastillasProducto}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.detalleLista}
              ListEmptyComponent={<Text style={styles.vacio}>No hay canastillas para este producto.</Text>}
              initialNumToRender={12}
              maxToRenderPerBatch={16}
              windowSize={7}
              renderItem={({ item }) => {
                const punteada = item.estado === 'punteada';
                const salio = item.estado === 'salio';
                const color = punteada ? colors.success : salio ? colors.mutedForeground : colors.amber;
                return (
                  <View style={styles.detalleCanastilla}>
                    <View style={styles.detalleFila}>
                      <Text style={styles.detalleNumero}>Canastilla #{item.canastillaNumero}</Text>
                      <View style={[styles.detalleEstado, { backgroundColor: punteada ? colors.green50 : salio ? colors.muted : '#FFFBEB' }]}>
                        <Text style={[styles.detalleEstadoText, { color }]}>{punteada ? 'Punteada' : salio ? 'Salió' : 'Pendiente'}</Text>
                      </View>
                    </View>
                    <Text style={styles.detalleCodigo}>Código {item.codigo}</Text>
                    <Text style={styles.detalleInfo}>Lote {item.orden} · {item.unds} und · {kg(item.netoKg)} kg</Text>
                    <Text style={styles.detalleInfo}>{item.tienda}</Text>
                    {punteada && (item.punteadaAt || item.punteadaPor) ? (
                      <Text style={styles.detalleInfo}>
                        Punteada{item.punteadaAt ? ` · ${fechaCorta(item.punteadaAt)} ${hora(item.punteadaAt)}` : ''}{item.punteadaPor ? ` · ${item.punteadaPor}` : ''}
                      </Text>
                    ) : salio && item.salida ? (
                      <Text style={styles.detalleInfo}>Salida: {item.salida}</Text>
                    ) : null}
                  </View>
                );
              }}
            />
          </View>
        </View>
      </Modal>
    </>
  );
}

function Seccion({ titulo }: { titulo: string }) {
  return (
    <View style={styles.seccion}>
      <Text style={styles.encabezadoText}>{titulo}</Text>
    </View>
  );
}

function Dato({ label, valor, color }: { label: string; valor: string; color?: string }) {
  return (
    <View style={styles.dato}>
      <Text style={styles.datoLabel}>{label}</Text>
      <Text style={[styles.datoValor, color ? { color } : null]}>{valor}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 12, gap: 10 },
  orden: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  numero: { backgroundColor: colors.primarySoft, borderRadius: radius.lg, paddingHorizontal: 10, paddingVertical: 6 },
  numeroText: { fontSize: 18, fontWeight: '700', color: colors.primary, fontVariant: ['tabular-nums'] },
  cliente: { fontSize: 15, fontWeight: '700', color: colors.foreground, textTransform: 'uppercase' },
  meta: { fontSize: 12, color: colors.mutedForeground, marginTop: 1 },
  estado: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.md, borderWidth: 1 },
  estadoCurso: { borderColor: '#FDE68A', backgroundColor: '#FFFBEB' },
  estadoCerrado: { borderColor: colors.green200, backgroundColor: colors.green50 },
  estadoText: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  progreso: {
    gap: 8,
    padding: 10,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    ...shadow.sm,
  },
  totales: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  totalLabel: { fontSize: 10, fontWeight: '600', color: colors.mutedForeground, textTransform: 'uppercase' },
  totalValor: { fontSize: 22, fontWeight: '700', color: colors.foreground, fontVariant: ['tabular-nums'] },
  pct: { fontSize: 28, fontWeight: '800', fontVariant: ['tabular-nums'] },
  barra: { height: 10, borderRadius: 5, backgroundColor: colors.muted, overflow: 'hidden' },
  barraLlena: { height: 10, borderRadius: 5 },
  tabs: { flexDirection: 'row', backgroundColor: colors.muted, borderRadius: radius.lg, padding: 3, gap: 3 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 38, paddingHorizontal: 4, borderRadius: radius.md },
  tabActivo: { backgroundColor: colors.card, ...shadow.sm },
  tabText: { fontSize: 12, fontWeight: '600', color: colors.mutedForeground, textAlign: 'center' },
  pendientesHeader: { paddingVertical: 6, gap: 2 },
  pendientesTitulo: { fontSize: 15, fontWeight: '700', color: colors.destructive, fontVariant: ['tabular-nums'] },
  pendienteNumero: { fontSize: 13, fontWeight: '700', color: colors.foreground, fontVariant: ['tabular-nums'] },
  tablaFila: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  tablaEncabezado: { backgroundColor: colors.muted, paddingVertical: 8 },
  tablaCelda: { fontSize: 13, color: colors.foreground, fontVariant: ['tabular-nums'] },
  tablaBarcode: { fontSize: 14, fontWeight: '700', color: colors.primary, textDecorationLine: 'underline', fontVariant: ['tabular-nums'] },
  tablaProducto: { fontSize: 12, fontWeight: '600', color: colors.foreground, textTransform: 'uppercase', marginTop: 1 },
  colNo: { width: 24 },
  colLote: { width: 44, textAlign: 'center' },
  colUnd: { width: 30, textAlign: 'center' },
  colKg: { width: 54, textAlign: 'right' },
  modalFondo: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: 14 },
  modalCaja: { maxHeight: '92%', backgroundColor: colors.background, borderRadius: radius.xl, padding: 12 },
  modalTitulo: { fontSize: 16, fontWeight: '700', color: colors.foreground, fontVariant: ['tabular-nums'] },  tabTextActivo: { color: colors.primary },
  detalleProducto: { height: '90%', backgroundColor: colors.background, borderRadius: radius.xl, overflow: 'hidden' },
  detalleCabecera: { padding: 14, gap: 4, backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.border },
  detalleVolver: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, minHeight: 44, paddingRight: 14 },
  detalleVolverText: { color: colors.primary, fontSize: 15, fontWeight: '700' },
  detalleTitulo: { color: colors.mutedForeground, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
  detalleNombre: { color: colors.foreground, fontSize: 18, fontWeight: '700' },
  detalleResumen: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 6 },
  detalleResumenText: { color: colors.mutedForeground, fontSize: 12, fontWeight: '700' },
  detalleLista: { padding: 12, gap: 8, paddingBottom: 24 },
  detalleCanastilla: { padding: 12, gap: 4, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, backgroundColor: colors.card },
  detalleFila: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  detalleNumero: { color: colors.foreground, fontSize: 16, fontWeight: '700', flexShrink: 1 },
  detalleEstado: { borderRadius: radius.md, paddingHorizontal: 8, paddingVertical: 4 },
  detalleEstadoText: { fontSize: 12, fontWeight: '700' },
  detalleCodigo: { color: colors.primary, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  detalleInfo: { color: colors.mutedForeground, fontSize: 13 },
  scan: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 4,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(0,107,91,0.5)',
    backgroundColor: colors.primaryTint,
  },
  scanCerrado: { borderStyle: 'solid', borderColor: colors.border, backgroundColor: colors.muted },
  scanTitle: { fontSize: 15, fontWeight: '700', color: colors.primary },
  scanInput: { flex: 1, height: 46, fontSize: 17, fontWeight: '600', color: colors.foreground, paddingVertical: 0 },
  iconBtn: { padding: 10, borderRadius: radius.lg },
  resultado: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.lg,
    borderWidth: 1,
    backgroundColor: colors.card,
  },
  resultadoTitle: { fontSize: 14, fontWeight: '700' },
  resultadoText: { fontSize: 13, color: colors.mutedForeground },
  esperando: { alignItems: 'center', gap: 10, paddingVertical: 36, paddingHorizontal: 24 },
  esperandoText: { textAlign: 'center', fontSize: 14, lineHeight: 20, color: colors.mutedForeground },
  // Ilustración de la etiqueta de canastilla (misma distribución que la impresa en 6×6 cm).
  etiqueta: {
    borderWidth: 2,
    borderColor: '#111',
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  etqFila: { flexDirection: 'row', borderBottomWidth: 2, borderBottomColor: '#111' },
  etqCelda: { paddingHorizontal: 8, paddingVertical: 6, borderRightWidth: 2, borderRightColor: '#111' },
  etqUltima: { borderRightWidth: 0 },
  etqBloque: { paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: 2, borderBottomColor: '#111' },
  etqLabel: { fontSize: 10, fontWeight: '700', color: '#111', textTransform: 'uppercase' },
  etqGrande: { fontSize: 26, fontWeight: '800', color: '#111', fontVariant: ['tabular-nums'] },
  etqMediano: { fontSize: 17, fontWeight: '800', color: '#111', textAlign: 'center' },
  etqProducto: { fontSize: 20, fontWeight: '800', color: '#111', textAlign: 'center', lineHeight: 24 },
  etqChico: { fontSize: 12, fontWeight: '700', color: '#111', textAlign: 'center' },
  etqCodigo: { fontSize: 13, fontWeight: '700', color: '#111', letterSpacing: 1.5, marginTop: 2, fontVariant: ['tabular-nums'] },
  barras: { flexDirection: 'row', alignItems: 'flex-end', paddingTop: 2 },
  listaBox: { flex: 1, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, overflow: 'hidden' },
  encabezadoText: { fontSize: 11, fontWeight: '700', color: colors.mutedForeground, textTransform: 'uppercase' },
  vacio: { padding: 24, textAlign: 'center', fontSize: 14, color: colors.mutedForeground },
  fila: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    minHeight: 54,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  filaPunteada: { backgroundColor: '#DCFCE7' },
  filaSalio: { backgroundColor: colors.muted },
  punto: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.amber },
  producto: { fontSize: 14, fontWeight: '600', color: colors.foreground, textTransform: 'uppercase' },
  kg: { fontSize: 15, fontWeight: '700', color: colors.foreground, fontVariant: ['tabular-nums'] },
  salio: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: radius.md, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  salioText: { fontSize: 10, fontWeight: '700', color: colors.mutedForeground, textTransform: 'uppercase' },
  seccion: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 4,
    backgroundColor: colors.muted,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  dato: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  datoLabel: { fontSize: 14, color: colors.mutedForeground },
  datoValor: { fontSize: 15, fontWeight: '700', color: colors.foreground, fontVariant: ['tabular-nums'] },
});
