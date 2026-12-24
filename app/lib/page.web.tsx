import React from 'react';
import { sealed, type PageProps } from './page-html';

// An empty `sandbox` gives the page an origin of its own, with no script, form, popup or navigation of the app.
export const Page = ({ html, dark, title }: PageProps) => (
  <iframe sandbox="" srcDoc={sealed(html, dark)} title={title} tabIndex={-1} referrerPolicy="no-referrer"
    style={{ width: '100%', height: '100%', border: 0, pointerEvents: 'none', colorScheme: dark ? 'dark' : 'light' }} />
);
