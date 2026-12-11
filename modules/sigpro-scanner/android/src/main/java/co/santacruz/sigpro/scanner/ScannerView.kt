package co.santacruz.sigpro.scanner

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.text.InputType
import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class ScannerView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onScan by EventDispatcher()
  private val onScannerFocus by EventDispatcher()
  private val onScannerBlur by EventDispatcher()

  private val input = EditText(context).apply {
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    background = null
    setPadding(0, 0, 0, 0)
    textSize = 17f
    setTypeface(typeface, Typeface.BOLD)
    hint = "Pistolea la etiqueta de la canastilla"
    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
    setSingleLine(true)
    imeOptions = EditorInfo.IME_ACTION_DONE
    showSoftInputOnFocus = false
    importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO
    onFocusChangeListener = OnFocusChangeListener { _, focused ->
      if (focused) onScannerFocus(emptyMap<String, Any>())
      else onScannerBlur(emptyMap<String, Any>())
    }
    setOnEditorActionListener { _, _, event ->
      if (event == null || event.action == KeyEvent.ACTION_UP) {
        val code = text.toString()
        // Clear on Android's UI thread before another keyboard-wedge scan can arrive.
        text.clear()
        onScan(mapOf("text" to code))
      }
      true
    }
  }

  init {
    addView(input)
  }

  fun focusScanner() {
    if (!input.hasFocus()) input.requestFocus()
  }

  fun setShowKeyboard(show: Boolean) {
    input.showSoftInputOnFocus = show
    val keyboard = context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
    if (show) {
      input.requestFocus()
      keyboard.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
    } else {
      keyboard.hideSoftInputFromWindow(input.windowToken, 0)
    }
  }

  fun setTextColor(color: String) {
    input.setTextColor(Color.parseColor(color))
  }

  fun setHintColor(color: String) {
    input.setHintTextColor(Color.parseColor(color))
  }
}
