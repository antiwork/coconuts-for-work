import React from 'react';
import { AccessibilityInfo, Pressable, View, useColorScheme, type HostInstance, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { setting, useTheme } from './theme';

// The controls of the app are Liquid Glass on iOS 26 and later. Elsewhere, and with Reduce Transparency, they are solid.
const CAN = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
const useSolid = setting(() => AccessibilityInfo.isReduceTransparencyEnabled(), 'reduceTransparencyChanged');
const useGlass = () => !useSolid() && CAN;

interface Surface { tint?: string; interactive?: boolean; style?: StyleProp<ViewStyle>; children?: React.ReactNode }

export function Glass({ tint, interactive, style, children }: Surface) {
  const t = useTheme();
  const dark = useColorScheme() === 'dark'; // There a control is lighter than a card, because a shadow does not show.
  const base = { borderRadius: 24, alignItems: 'center', justifyContent: 'center' } as const;
  // UIKit draws no glass below a full opacity, so nothing here or above it fades.
  return useGlass() ? <GlassView tintColor={tint} isInteractive={interactive} style={[base, style]}>{children}</GlassView>
    : <View style={[base, { backgroundColor: tint ?? (dark ? t.faint : t.card), borderWidth: 1, borderColor: tint ?? (dark ? '#44444B' : t.faint), boxShadow: '0 4px 16px rgba(0,0,0,0.12)' }, style]}>{children}</View>;
}

export function Control({ tint, style, children, ...press }: Omit<PressableProps, 'style' | 'children'> & Surface & { ref?: React.Ref<HostInstance> }) {
  const glass = useGlass();
  return (
    <Pressable accessibilityRole="button" {...press} style={({ pressed }) => ({ opacity: pressed && !glass ? 0.7 : 1 })}>
      <Glass tint={tint} interactive style={[{ minHeight: 44 }, style]}>{children}</Glass>
    </Pressable>
  );
}
