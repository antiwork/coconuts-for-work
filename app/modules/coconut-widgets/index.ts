// The native side of the Home Screen widgets (lib/home-screen.ts). iPhone: it keeps the widgets' file and pictures in
// the App Group of the app, where the widget extension (`home-screen/`) reads them. Android: in the files of the app,
// where the widget (`android/.../CoconutWidgetProvider.kt`) reads them. A build without it (the web) has no widgets.
import { requireOptionalNativeModule } from 'expo-modules-core';

export type Choice = { id: string; size: string };
export type Shelf = {
  configured?(): Promise<Choice[]>;
  pin?(id: string): Promise<boolean>;
  // iPhone: true when the widgets have a key of their own for this address. A key of another address goes, and `key` takes its place.
  key?(address: string, key?: string): boolean;
  // True when a picture of this name is kept already.
  has(name: string): boolean;
  // Keeps the file of the widgets (JSON) and the new pictures (name -> base64 PNG), drops each picture that the file
  // no longer names, and asks the system to draw the widgets again.
  save(json: string, pictures: Record<string, string>): Promise<void>;
};

export const homeScreen = requireOptionalNativeModule<Shelf>('CoconutWidgets');
