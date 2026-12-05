package co.santacruz.sigpro.avisos

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import kotlin.math.PI
import kotlin.math.sin

/** Pitido intermitente de 3 s por el canal de alarma, a volumen máximo (bodega ruidosa). */
object Pitido {
  private const val RATE = 22050
  private const val FRECUENCIA = 2900.0
  private const val DURACION_MS = 3000
  private const val ENCENDIDO_MS = 250
  private const val CICLO_MS = 375

  private val muestras: ShortArray by lazy {
    val total = RATE * DURACION_MS / 1000
    val enc = RATE * ENCENDIDO_MS / 1000
    val ciclo = RATE * CICLO_MS / 1000
    ShortArray(total) { i ->
      val pos = i % ciclo
      if (pos >= enc) 0
      else {
        // Rampa de 5 ms para evitar "clics" al prender/apagar el tono.
        val rampa = RATE / 200
        val env = minOf(1.0, pos / rampa.toDouble(), (enc - pos) / rampa.toDouble())
        (sin(2 * PI * FRECUENCIA * i / RATE) * env * Short.MAX_VALUE * 0.9).toInt().toShort()
      }
    }
  }

  fun sonar(context: Context) {
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val previo = audio.getStreamVolume(AudioManager.STREAM_ALARM)
    runCatching {
      audio.setStreamVolume(AudioManager.STREAM_ALARM, audio.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
    }
    val track = AudioTrack.Builder()
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_ALARM)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build(),
      )
      .setAudioFormat(
        AudioFormat.Builder()
          .setSampleRate(RATE)
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .build(),
      )
      .setTransferMode(AudioTrack.MODE_STATIC)
      .setBufferSizeInBytes(muestras.size * 2)
      .build()
    track.write(muestras, 0, muestras.size)
    track.play()
    Handler(Looper.getMainLooper()).postDelayed({
      runCatching { track.stop() }
      track.release()
      runCatching { audio.setStreamVolume(AudioManager.STREAM_ALARM, previo, 0) }
    }, DURACION_MS + 200L)
  }
}
