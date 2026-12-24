// The HTML of a widget comes from anyone who writes to the company, so it gets no script, no network and no part of the app.
// The frame of each platform blocks this too: page.web.tsx in a browser, page.tsx on a phone.
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
const HEAD = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">`
  + '<meta name="viewport" content="width=device-width"><style>*,::before,::after{animation:none!important;transition:none!important}</style>';

export const sealed = (html: string, dark: boolean) => `${HEAD}<style>:root{color-scheme:${dark ? 'dark' : 'light'}}body{margin:0;overflow:hidden}</style>${html}`;

export interface PageProps { html: string; dark: boolean; title: string }
