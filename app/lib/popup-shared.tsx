// What the select of each platform shares (popup.tsx, popup.ios.tsx, popup.android.tsx): its props and its label.
import React from 'react';
import { Text, View } from 'react-native';
import { useTheme } from './theme';

export interface PopupItem { value: string; text: string }
export interface PopupProps {
  testID: string;
  // What a screen reader says, and the first line of the menu of a browser.
  title: string;
  // The words on the control: the chosen item, or the placeholder (`dim`).
  label: string;
  dim: boolean;
  items: PopupItem[];
  chosen: string;
  onPick: (value: string) => void;
}

export const popupBox = { flexDirection: 'row', alignItems: 'center', gap: 7, height: 36, paddingHorizontal: 12, borderRadius: 18, flexShrink: 1 } as const;

// The label with an up and down chevron, which says that this is a select.
export function PopupLabel({ testID, label, dim }: { testID: string; label: string; dim: boolean }) {
  const t = useTheme();
  const chevron = (turn: string) => <View style={{ width: 6, height: 6, borderColor: t.soft, borderTopWidth: 1.5, borderLeftWidth: 1.5, transform: [{ rotate: turn }] }} />;
  return (
    <>
      <Text testID={`${testID}-name`} numberOfLines={1} style={{ color: dim ? t.soft : t.ink, fontSize: 15, fontWeight: '500', flexShrink: 1 }}>{label}</Text>
      <View style={{ gap: 3, alignItems: 'center' }}>{chevron('45deg')}{chevron('225deg')}</View>
    </>
  );
}
