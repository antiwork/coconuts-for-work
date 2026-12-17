// The select on an iPhone: a SwiftUI menu that opens at the control (@expo/ui).
import React from 'react';
import { View } from 'react-native';
import { Button, HStack, Host, Image, Menu, Text } from '@expo/ui/swift-ui';
import { font, foregroundStyle, lineLimit } from '@expo/ui/swift-ui/modifiers';
import { useTheme } from './theme';
import { popupBox, type PopupProps } from './popup-shared';

export function Popup({ testID, title, label, dim, items, chosen, onPick }: PopupProps) {
  const t = useTheme();
  return (
    <View testID={testID} accessibilityLabel={title} style={[popupBox, { gap: 0 }]}>
      <Host matchContents>
        <Menu label={(
          <HStack spacing={6}>
            <Text modifiers={[font({ size: 15, weight: 'medium' }), foregroundStyle(dim ? t.soft : t.ink), lineLimit(1)]}>{label}</Text>
            <Image systemName="chevron.up.chevron.down" size={11} color={t.soft} />
          </HStack>
        )}>
          {items.map((item) => (
            <Button key={item.value} label={item.text} systemImage={item.value === chosen ? 'checkmark' : undefined} onPress={() => onPick(item.value)} />
          ))}
        </Menu>
      </Host>
    </View>
  );
}
