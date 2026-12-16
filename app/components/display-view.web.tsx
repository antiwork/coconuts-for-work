import { createElement } from "react";

// On the web what a session shows is a frame with no origin and no rights but scripts, as the Exact app drew it.
export const DisplayView = ({ html, title }: { html: string; title: string }) =>
  createElement("iframe", {
    "data-testid": "display",
    sandbox: "allow-scripts",
    srcDoc: html,
    style: { border: "none", flex: 1, width: "100%", height: "100%" },
    title,
  });
