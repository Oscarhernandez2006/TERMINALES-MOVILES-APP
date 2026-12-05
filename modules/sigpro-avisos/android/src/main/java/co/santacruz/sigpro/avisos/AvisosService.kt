package co.santacruz.sigpro.avisos

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL

/**
 * Servicio en primer plano que consulta GET /picking/tareas cada 20 s y, cuando aparece una
 * pre-orden de alistamiento que la terminal no había visto, muestra una notificación por orden
 * madre y suena el pitido. Sigue funcionando con la app cerrada y arranca con el equipo.
 */
class AvisosService : Service() {
  private lateinit var hilo: HandlerThread
  private lateinit var handler: Handler
  private var wakeLock: PowerManager.WakeLock? = null

  private val ciclo = object : Runnable {
    override fun run() {
      if (consultar()) handler.postDelayed(this, INTERVALO_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    crearCanales(this)
    hilo = HandlerThread("sigpro-avisos").apply { start() }
    handler = Handler(hilo.looper)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val tipo = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
    ServiceCompat.startForeground(this, ID_SERVICIO, notificacionServicio(), tipo)
    if (prefs(this).getString(K_TOKEN, null).isNullOrEmpty()) {
      stopSelf()
      return START_NOT_STICKY
    }
    if (wakeLock == null) {
      // Mantiene la CPU despierta con la pantalla apagada para no perder avisos.
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sigpro:avisos").apply {
        setReferenceCounted(false)
        acquire()
      }
    }
    handler.removeCallbacks(ciclo)
    handler.post(ciclo)
    return START_STICKY
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    hilo.quitSafely()
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
    super.onDestroy()
  }

  /** Devuelve false cuando hay que dejar de consultar (sesión vencida). */
  private fun consultar(): Boolean {
    val p = prefs(this)
    val base = p.getString(K_URL, null) ?: return false
    val token = p.getString(K_TOKEN, null) ?: return false
    val con = (URL("${base.trimEnd('/')}/picking/tareas").openConnection() as HttpURLConnection).apply {
      connectTimeout = 10_000
      readTimeout = 10_000
      setRequestProperty("Authorization", "Bearer $token")
      setRequestProperty("Accept", "application/json")
    }
    try {
      val code = con.responseCode
      if (code == 401) {
        sesionVencida()
        return false
      }
      if (code !in 200..299) return true
      val json = con.inputStream.bufferedReader().use { it.readText() }
      procesar(JSONArray(json))
    } catch (_: Exception) {
      // Sin red o servidor caído: se reintenta en el siguiente ciclo.
    } finally {
      con.disconnect()
    }
    return true
  }

  private fun procesar(tareas: JSONArray) {
    val p = prefs(this)
    val vistos = p.getStringSet(K_VISTOS, emptySet()) ?: emptySet()
    val actuales = HashSet<String>()
    val nuevas = LinkedHashMap<String, MutableList<Tarea>>()
    for (i in 0 until tareas.length()) {
      val o = tareas.getJSONObject(i)
      val t = Tarea(o.getString("id"), o.getString("ordenId"), o.optString("orden"), o.optString("cliente"))
      actuales += t.id
      if (t.id !in vistos) nuevas.getOrPut(t.ordenId) { mutableListOf() } += t
    }
    p.edit().putStringSet(K_VISTOS, actuales).apply()
    if (nuevas.isEmpty()) return
    nuevas.values.forEach { avisar(it) }
    Pitido.sonar(this)
  }

  private fun avisar(tareas: List<Tarea>) {
    val t = tareas.first()
    val tiendas = if (tareas.size == 1) "1 tienda" else "${tareas.size} tiendas"
    val n = NotificationCompat.Builder(this, CANAL_ALERTA)
      .setSmallIcon(android.R.drawable.stat_notify_more)
      .setContentTitle("Nueva tarea de alistamiento")
      .setContentText("${t.orden} · ${t.cliente} · $tiendas")
      .setStyle(NotificationCompat.BigTextStyle().bigText("Orden ${t.orden}\n${t.cliente}\n$tiendas por alistar"))
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVibrate(longArrayOf(0, 600, 300, 600, 300, 600))
      .setAutoCancel(true)
      .setContentIntent(abrirApp())
      .build()
    notificar(t.ordenId.hashCode(), n)
  }

  private fun sesionVencida() {
    val n = NotificationCompat.Builder(this, CANAL_ALERTA)
      .setSmallIcon(android.R.drawable.stat_notify_error)
      .setContentTitle("SIGPRO: sesión vencida")
      .setContentText("Abre SIGPRO e inicia sesión para seguir recibiendo tareas.")
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setContentIntent(abrirApp())
      .build()
    notificar(ID_SESION, n)
    borrarSesion(this)
    stopSelf()
  }

  private fun notificar(id: Int, n: Notification) {
    if (Build.VERSION.SDK_INT >= 33 &&
      ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return
    NotificationManagerCompat.from(this).notify(id, n)
  }

  private fun notificacionServicio(): Notification =
    NotificationCompat.Builder(this, CANAL_SERVICIO)
      .setSmallIcon(android.R.drawable.ic_popup_reminder)
      .setContentTitle("SIGPRO Móvil")
      .setContentText("Atento a nuevas tareas de alistamiento")
      .setOngoing(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(abrirApp())
      .build()

  private fun abrirApp(): PendingIntent? {
    val intent = packageManager.getLaunchIntentForPackage(packageName) ?: return null
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private data class Tarea(val id: String, val ordenId: String, val orden: String, val cliente: String)

  companion object {
    private const val INTERVALO_MS = 20_000L
    private const val ID_SERVICIO = 4101
    private const val ID_SESION = 4102
    private const val CANAL_SERVICIO = "sigpro_servicio"
    private const val CANAL_ALERTA = "sigpro_alistamiento"
    private const val PREFS = "sigpro_avisos"
    private const val K_URL = "url"
    private const val K_TOKEN = "token"
    private const val K_VISTOS = "vistos"

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun guardarSesion(c: Context, url: String, token: String) {
      prefs(c).edit().putString(K_URL, url).putString(K_TOKEN, token).apply()
      NotificationManagerCompat.from(c).cancel(ID_SESION)
    }

    fun borrarSesion(c: Context) {
      prefs(c).edit().remove(K_TOKEN).apply()
    }

    fun haySesion(c: Context) = !prefs(c).getString(K_TOKEN, null).isNullOrEmpty()

    fun arrancar(c: Context) {
      ContextCompat.startForegroundService(c, Intent(c, AvisosService::class.java))
    }

    private fun crearCanales(c: Context) {
      if (Build.VERSION.SDK_INT < 26) return
      val nm = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.createNotificationChannel(
        NotificationChannel(CANAL_SERVICIO, "Servicio de avisos", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Mantiene la terminal atenta a nuevas tareas"
          setShowBadge(false)
        },
      )
      nm.createNotificationChannel(
        NotificationChannel(CANAL_ALERTA, "Tareas de alistamiento", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Aviso cuando llega una nueva orden para alistar"
          // El pitido de 3 s lo reproduce el servicio; el canal solo vibra.
          setSound(null, null)
          enableVibration(true)
          vibrationPattern = longArrayOf(0, 600, 300, 600, 300, 600)
        },
      )
    }
  }
}
