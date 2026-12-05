package co.santacruz.sigpro.avisos

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SigproAvisosModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "Sin contexto de Android" }

  override fun definition() = ModuleDefinition {
    Name("SigproAvisos")

    Function("iniciar") { baseUrl: String, token: String ->
      AvisosService.guardarSesion(context, baseUrl, token)
      AvisosService.arrancar(context)
    }

    Function("detener") {
      AvisosService.borrarSesion(context)
      context.stopService(Intent(context, AvisosService::class.java))
    }

    Function("probarSonido") {
      Pitido.sonar(context)
    }

    Function("sinRestriccionBateria") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return@Function true
      val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    Function("pedirSinRestriccionBateria") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        @SuppressLint("BatteryLife")
        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
          .setData(Uri.parse("package:${context.packageName}"))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(intent) }
      }
    }
  }
}
