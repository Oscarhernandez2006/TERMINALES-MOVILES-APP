import { PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

interface SigproAvisosNative {
  iniciar(baseUrl: string, token: string): void;
  detener(): void;
  probarSonido(): void;
  sinRestriccionBateria(): boolean;
  pedirSinRestriccionBateria(): void;
}

// Null en Expo Go / web: ahí los avisos en segundo plano no están disponibles.
const nativo = requireOptionalNativeModule<SigproAvisosNative>('SigproAvisos');

export const avisosDisponibles = nativo != null;

/** Arranca (o actualiza) el servicio que avisa con notificación + pitido las nuevas tareas de alistamiento. */
export async function iniciarAvisos(baseUrl: string, token: string) {
  if (!nativo) return;
  if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
    await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS').catch(() => undefined);
  }
  nativo.iniciar(baseUrl, token);
  if (!nativo.sinRestriccionBateria()) nativo.pedirSinRestriccionBateria();
}

export function detenerAvisos() {
  nativo?.detener();
}

export function probarPitido() {
  nativo?.probarSonido();
}
