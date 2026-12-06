import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Keyboard as RNKeyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { CircleCheck, Keyboard, LoaderCircle, LockKeyhole, LogOut, ScanBarcode, TriangleAlert } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { formatFecha, kg } from '@/features/picking/api';
import {
  formatOI,
  formatOP,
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

type Lectura =
  | { estado: 'procesando'; codigo: string }
  | { estado: 'ok'; codigo: string; producto: string; detalle: string }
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

  const scanner = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [escaneo, setEscaneo] = useState('');
  const [teclado, setTeclado] = useState(false);
  const [lectura, setLectura] = useState<Lectura | null>(null);
  const [vista, setVista] = useState<'punteo' | 'reporte'>('punteo');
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
  const filas = useMemo(() => ordenarParaPuntear(items), [items]);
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

  function cambiarVista(v: 'punteo' | 'reporte') {
    setVista(v);
    if (v === 'punteo') enfocarScanner();
    else RNKeyboard.dismiss();
  }

  function alternarTeclado() {
    const abrir = !teclado;
    setTeclado(abrir);
    if (abrir) {
      // El teclado solo aparece al volver a enfocar con showSoftInputOnFocus activo.
      setTimeout(() => {
        scanner.current?.blur();
        scanner.current?.focus();
      }, 50);
    } else {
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
      if (!/^[1-9]\d{7}$/.test(codigo)) throw new Error('Código no válido: pistolea la etiqueta de la canastilla (8 dígitos).');
      const enLista = itemsRef.current.find((i) => i.codigo === codigo);
      if (localesRef.current[codigo] || enLista?.estado === 'punteada') {
        throw new Error(`La canastilla ${codigo} ya fue punteada.`);
      }
      if (enLista?.estado === 'pendiente') {
        // Canastilla de la lista: se marca ya y el servidor confirma en segundo plano.
        marcarLocal(codigo, new Date().toISOString());
        setLectura({
          estado: 'ok',
          codigo,
          producto: enLista.productoNombre,
          detalle: `Canastilla #${enLista.canastillaNumero} · ${enLista.unds} und · ${kg(enLista.netoKg)} kg`,
        });
        vibrar(Haptics.NotificationFeedbackType.Success);
        puntear.mutateAsync(codigo).catch((err: unknown) => {
          // 409: otro operario ya la punteó; queda en verde igual.
          if ((err as { response?: { status?: number } }).response?.status === 409) return;
          marcarLocal(codigo, null);
          fallo(codigo, err);
        });
        return;
      }
      setLectura({ estado: 'procesando', codigo });
      const { item } = await puntear.mutateAsync(codigo);
      setLectura({
        estado: 'ok',
        codigo: item.codigo,
        producto: item.productoNombre,
        detalle: `Canastilla #${item.canastillaNumero} · ${item.unds} und · ${kg(item.netoKg)} kg`,
      });
      vibrar(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      fallo(codigo, err);
    }
  }

  // Cada lectura se procesa de inmediato, sin esperar la respuesta de la anterior.
  function onScan() {
    const codigo = escaneo.trim().toUpperCase();
    setEscaneo('');
    scanner.current?.focus();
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
            {o?.productionOrder.cliente?.concepto ?? (orden.isError ? 'Error' : 'Cargando…')}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {o ? `${formatOP(o.productionOrder.opNumber)} · Proceso ${formatFecha(o.productionOrder.processDate)}` : ''}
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
        {(['punteo', 'reporte'] as const).map((v) => (
          <Pressable key={v} onPress={() => cambiarVista(v)} style={[styles.tab, vista === v && styles.tabActivo]}>
            <Text style={[styles.tabText, vista === v && styles.tabTextActivo]}>
              {v === 'punteo' ? `Punteo (${resumen.faltan} faltan)` : 'Reporte'}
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
              <TextInput
                ref={scanner}
                value={escaneo}
                onChangeText={setEscaneo}
                onSubmitEditing={onScan}
                onBlur={() => {
                  if (!dialogoRef.current && vistaRef.current === 'punteo') enfocarScanner();
                }}
                autoFocus
                submitBehavior="submit"
                showSoftInputOnFocus={teclado}
                keyboardType="number-pad"
                returnKeyType="done"
                placeholder="Pistolea la etiqueta de la canastilla"
                placeholderTextColor={colors.mutedForeground}
                style={styles.scanInput}
                importantForAutofill="no"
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

          {lectura && <Resultado lectura={lectura} />}

          <View style={styles.listaBox}>
            <View style={styles.encabezado}>
              <Text style={[styles.encabezadoText, { flex: 1 }]}>Canastilla / producto</Text>
              <Text style={styles.encabezadoText}>Kg</Text>
            </View>
            <FlatList
              data={filas}
              keyExtractor={(i) => i.id}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ flexGrow: 1 }}
              initialNumToRender={20}
              ListEmptyComponent={
                <Text style={styles.vacio}>
                  {orden.isLoading ? 'Cargando…' : orden.isError ? errorMessage(orden.error, 'No se pudo cargar la orden.') : 'La orden no tiene canastillas.'}
                </Text>
              }
              renderItem={({ item }) => <FilaCanastilla item={item} />}
            />
          </View>
        </>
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
  return (
    <View style={[styles.resultado, { borderColor: colors.green200, backgroundColor: colors.green50 }]}>
      <CircleCheck size={22} color={colors.success} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.resultadoTitle, { color: '#15803D' }]}>La etiqueta {lectura.codigo} fue punteada con éxito</Text>
        <Text style={[styles.resultadoText, { color: '#15803D' }]} numberOfLines={2}>
          {lectura.producto} · {lectura.detalle}
        </Text>
      </View>
    </View>
  );
}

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
  const faltantes = useMemo(() => ordenarParaPuntear(items).filter((i) => i.estado === 'pendiente'), [items]);
  const salieron = useMemo(() => items.filter((i) => i.estado === 'salio'), [items]);

  return (
    <>
      <ScrollView style={styles.listaBox} contentContainerStyle={{ paddingBottom: 12 }}>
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
          <View key={g.codigo} style={[styles.fila, !g.faltan && styles.filaPunteada]}>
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
          </View>
        ))}

        <Seccion titulo={`Canastillas faltantes (${faltantes.length})`} />
        {faltantes.length ? (
          faltantes.map((i) => <FilaCanastilla key={i.id} item={i} />)
        ) : (
          <Text style={styles.vacio}>{resumen.total ? 'No falta ninguna canastilla.' : 'Sin canastillas.'}</Text>
        )}

        {salieron.length > 0 && (
          <>
            <Seccion titulo={`Salieron del inventario (${salieron.length})`} />
            {salieron.map((i) => (
              <FilaCanastilla key={i.id} item={i} />
            ))}
          </>
        )}
      </ScrollView>

      {activa && (
        <Button
          title="Cerrar punteo"
          icon={LogOut}
          variant={resumen.faltan ? 'danger' : 'primary'}
          onPress={onCerrar}
          loading={cerrando}
        />
      )}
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
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 38, borderRadius: radius.md },
  tabActivo: { backgroundColor: colors.card, ...shadow.sm },
  tabText: { fontSize: 13, fontWeight: '600', color: colors.mutedForeground },
  tabTextActivo: { color: colors.primary },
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
  listaBox: { flex: 1, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, overflow: 'hidden' },
  encabezado: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: colors.muted,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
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
