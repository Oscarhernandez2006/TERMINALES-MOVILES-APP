import { forwardRef, useEffect, useImperativeHandle, useRef, type ComponentRef } from 'react';
import { TextInput, type StyleProp, type TextStyle } from 'react-native';
import { colors } from '@/lib/theme';

export type ScannerHandle = {
  focus(): void;
  isFocused(): boolean;
};

export type ScannerProps = {
  onScan(code: string): void;
  onBlur(): void;
  showKeyboard: boolean;
  style: StyleProp<TextStyle>;
};

export const ScannerInput = forwardRef<ScannerHandle, ScannerProps>(function ScannerInput(props, ref) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus(),
    isFocused: () => input.current?.isFocused() ?? false,
  }), []);
  useEffect(() => {
    if (props.showKeyboard) {
      input.current?.blur();
      input.current?.focus();
    }
  }, [props.showKeyboard]);

  return (
    <TextInput
      ref={input}
      onSubmitEditing={(event) => {
        const code = event.nativeEvent.text;
        input.current?.clear();
        props.onScan(code);
      }}
      onBlur={props.onBlur}
      autoFocus
      submitBehavior="submit"
      showSoftInputOnFocus={props.showKeyboard}
      autoCapitalize="characters"
      autoCorrect={false}
      spellCheck={false}
      returnKeyType="done"
      placeholder="Pistolea la etiqueta de la canastilla"
      placeholderTextColor={colors.mutedForeground}
      style={props.style}
      importantForAutofill="no"
    />
  );
});
