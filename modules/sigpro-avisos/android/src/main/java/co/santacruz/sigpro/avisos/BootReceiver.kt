package co.santacruz.sigpro.avisos

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Al encender la terminal (o tras actualizar la app) retoma los avisos si hay sesión. */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val accion = intent.action
    if (accion != Intent.ACTION_BOOT_COMPLETED && accion != Intent.ACTION_MY_PACKAGE_REPLACED) return
    if (AvisosService.haySesion(context)) runCatching { AvisosService.arrancar(context) }
  }
}
