// The link that the camera read goes from the scan to the pairing screen under it.
type Listener = (link: string) => void;
let listener: Listener | null = null;

export const onScanned = (next: Listener) => {
  listener = next;
  return () => {
    if (listener === next) listener = null;
  };
};

export const scanned = (link: string) => listener?.(link);
