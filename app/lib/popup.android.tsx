// The select on Android: a Material menu that opens at the control (@expo/ui).
import React, { useState } from 'react';
import { Pressable } from 'react-native';
import { DropdownMenuGroup, DropdownMenuPopup, Host, SelectableDropdownMenuItem, Text } from '@expo/ui/jetpack-compose';
import { PopupLabel, popupBox, type PopupProps } from './popup-shared';

export function Popup({ testID, title, label, dim, items, chosen, onPick }: PopupProps) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable testID={testID} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={title} style={popupBox}>
      <PopupLabel testID={testID} label={label} dim={dim} />
      {/* The menu is a window of its own, and this host is its anchor: the whole control. */}
      <Host pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
        <DropdownMenuPopup expanded={open} onDismissRequest={() => setOpen(false)} anchorPosition="above">
          <DropdownMenuGroup>
            {items.map((item, index) => (
              <SelectableDropdownMenuItem key={item.value} selected={item.value === chosen} shapes={{ index, count: items.length }} colors={{ containerColor: 'transparent' }} onClick={() => { setOpen(false); onPick(item.value); }}>
                <SelectableDropdownMenuItem.Text><Text>{item.text}</Text></SelectableDropdownMenuItem.Text>
              </SelectableDropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuPopup>
      </Host>
    </Pressable>
  );
}
