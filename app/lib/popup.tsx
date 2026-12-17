// A select with the pop-up of the platform. This file is the browser: the menu of a <select> over the label.
// popup.ios.tsx is the menu of SwiftUI and popup.android.tsx the menu of Material, both from @expo/ui.
import React from 'react';
import { View } from 'react-native';
import { PopupLabel, popupBox, type PopupProps } from './popup-shared';

export function Popup({ testID, title, label, dim, items, chosen, onPick }: PopupProps) {
  return (
    <View testID={testID} style={popupBox}>
      <PopupLabel testID={testID} label={label} dim={dim} />
      {React.createElement('select', {
        'data-testid': `${testID}-select`, 'aria-label': title, value: chosen,
        onChange: (event: { target: { value: string } }) => onPick(event.target.value),
        style: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer', fontSize: 16 },
      }, items.map((item) => <option key={item.value} value={item.value}>{item.text}</option>))}
    </View>
  );
}
