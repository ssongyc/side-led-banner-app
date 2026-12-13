import { wrapDisplayText } from './wrapDisplayText';
import { forwardRef } from 'react';
import { Text as NativeText, type TextProps } from 'react-native';

export const Text = forwardRef<NativeText, TextProps>((props, ref) => (
  <NativeText {...props} ref={ref} allowFontScaling={false}>
      {props.selectable || props.numberOfLines === 1 ? props.children : wrapDisplayText(props.children)}
    </NativeText>
));
Text.displayName = 'AppText';
