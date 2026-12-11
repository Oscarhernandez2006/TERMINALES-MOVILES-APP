package co.santacruz.sigpro.scanner

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SigproScannerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SigproScanner")

    View(ScannerView::class) {
      Events("onScan", "onScannerFocus", "onScannerBlur")

      Prop("showKeyboard") { view: ScannerView, show: Boolean ->
        view.setShowKeyboard(show)
      }

      Prop("textColor") { view: ScannerView, color: String ->
        view.setTextColor(color)
      }

      Prop("hintColor") { view: ScannerView, color: String ->
        view.setHintColor(color)
      }

      AsyncFunction("focusScanner") { view: ScannerView ->
        view.focusScanner()
      }
    }
  }
}
