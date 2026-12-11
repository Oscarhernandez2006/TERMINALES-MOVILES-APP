import { requireNativeView } from 'expo';
import { forwardRef, useImperativeHandle, useRef } from 'react';
import { type NativeSyntheticEvent, type StyleProp, type TextStyle } from 'react-native';
import { colors } from '@/lib/theme';
import type { ScannerHandle, ScannerProps } from './ScannerInput';

type NativeScannerHandle = {
  focusScanner(): Promise<void>;
};

type NativeScannerProps = {
  ref: React.Ref<NativeScannerHandle>;
  onScan(event: NativeSyntheticEvent<{ text: string }>): void;
  onScannerFocus(): void;
  onScannerBlur(): void;
  showKeyboard: boolean;
  textColor: string;
  hintColor: string;
  style: StyleProp<TextStyle>;
};

const NativeScanner = requireNativeView<NativeScannerProps>('SigproScanner');

export const ScannerInput = forwardRef<ScannerHandle, ScannerProps>(function ScannerInput(props, ref) {
  const input = useRef<NativeScannerHandle>(null);
  const focused = useRef(false);
  useImperativeHandle(ref, () => ({
    focus: () => {
      input.current?.focusScanner().catch((error: unknown) => console.error('No se pudo enfocar el lector', error));
    },
    isFocused: () => focused.current,
  }), []);

  return (
    <NativeScanner
      ref={input}
      onScan={(event) => props.onScan(event.nativeEvent.text)}
      onScannerFocus={() => { focused.current = true; }}
      onScannerBlur={() => { focused.current = false; props.onBlur(); }}
      showKeyboard={props.showKeyboard}
      textColor={colors.foreground}
      hintColor={colors.mutedForeground}
      style={props.style}
    />
  );
});
