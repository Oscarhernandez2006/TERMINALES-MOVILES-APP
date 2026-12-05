import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { ChevronRight, Inbox, Search } from 'lucide-react-native';
import { formatFecha } from '@/features/picking/api';
import { formatOI, formatOP, useOrdenesPunteo } from '@/features/punteo/api';
import { errorMessage } from '@/lib/api';
import { colors, radius, shadow } from '@/lib/theme';

export default function PunteoOrdenesScreen() {
  const [busqueda, setBusqueda] = useState('');
  const ordenes = useOrdenesPunteo();

  const q = busqueda.trim().toUpperCase();
  const lista = (ordenes.data ?? []).filter(
    (o) =>
      !q ||
      [formatOI(o.oiNumber), formatOP(o.productionOrder.opNumber), o.productionOrder.cliente?.concepto, o.productionOrder.cliente?.nit ?? '']
        .join(' ')
        .toUpperCase()
        .includes(q),
  );

  return (
    <View style={styles.container}>
      <View style={styles.searchBox}>
        <Search size={18} color={colors.mutedForeground} />
        <TextInput
          value={busqueda}
          onChangeText={setBusqueda}
          placeholder="Buscar OI, OP o cliente"
          placeholderTextColor={colors.mutedForeground}
          style={styles.searchInput}
          autoCapitalize="characters"
        />
      </View>

      <Text style={styles.contador}>
        <Text style={styles.contadorNum}>{lista.length}</Text> orden(es) de inventario activa(s)
      </Text>

      {ordenes.isLoading ? (
        <View style={styles.vacio}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.vacioText}>Cargando…</Text>
        </View>
      ) : (
        <FlatList
          data={lista}
          keyExtractor={(o) => o.id}
          contentContainerStyle={{ gap: 8, paddingBottom: 16, flexGrow: 1 }}
          refreshControl={
            <RefreshControl refreshing={ordenes.isRefetching} onRefresh={() => void ordenes.refetch()} colors={[colors.primary]} />
          }
          ListEmptyComponent={
            <View style={[styles.vacio, styles.vacioBorde]}>
              <Inbox size={32} color={colors.mutedForeground} />
              <Text style={styles.vacioText}>
                {ordenes.isError
                  ? errorMessage(ordenes.error, 'No se pudieron cargar las órdenes.')
                  : q
                    ? 'Ninguna orden coincide con la búsqueda.'
                    : 'No hay órdenes de inventario activas. Créalas en escritorio.'}
              </Text>
            </View>
          }
          renderItem={({ item: o }) => {
            const pct = o.canastillas ? Math.floor((o.punteadas / o.canastillas) * 100) : 0;
            return (
              <Pressable
                onPress={() => router.push({ pathname: '/punteo/[id]', params: { id: o.id } })}
                style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
              >
                <View style={styles.numero}>
                  <Text style={styles.numeroText}>{formatOI(o.oiNumber)}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                  <Text style={styles.cliente} numberOfLines={1}>
                    {o.productionOrder.cliente?.concepto}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {formatOP(o.productionOrder.opNumber)} · Proceso {formatFecha(o.productionOrder.processDate)}
                  </Text>
                  <View style={styles.barra}>
                    <View style={[styles.barraLlena, { width: `${pct}%`, backgroundColor: pct >= 100 ? colors.success : colors.primary }]} />
                  </View>
                  <Text style={styles.meta}>
                    {o.punteadas}/{o.canastillas} canastillas punteadas · {pct}%
                  </Text>
                </View>
                <ChevronRight size={20} color={colors.mutedForeground} />
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 12, paddingTop: 12, gap: 10 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  searchInput: { flex: 1, fontSize: 15, color: colors.foreground, paddingVertical: 0 },
  contador: { fontSize: 13, color: colors.mutedForeground, paddingHorizontal: 2 },
  contadorNum: { fontWeight: '700', color: colors.foreground },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    ...shadow.sm,
  },
  cardPressed: { borderColor: 'rgba(0,107,91,0.5)', backgroundColor: colors.primaryTint },
  numero: { backgroundColor: colors.primarySoft, borderRadius: radius.lg, paddingHorizontal: 10, paddingVertical: 6 },
  numeroText: { fontSize: 18, fontWeight: '700', color: colors.primary, fontVariant: ['tabular-nums'] },
  cliente: { fontSize: 15, fontWeight: '700', color: colors.foreground, textTransform: 'uppercase' },
  meta: { fontSize: 12, color: colors.mutedForeground },
  barra: { height: 6, borderRadius: 3, backgroundColor: colors.muted, overflow: 'hidden' },
  barraLlena: { height: 6, borderRadius: 3 },
  vacio: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24 },
  vacioBorde: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, borderRadius: radius.xl },
  vacioText: { fontSize: 14, color: colors.mutedForeground, textAlign: 'center' },
});
