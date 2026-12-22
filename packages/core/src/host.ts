interface HostEvents {
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

/** Without a document or navigator (Node, workers) the parts stay absent and every caller has to do without them. */
interface Host extends HostEvents {
  document?: HostEvents & {
    visibilityState?: string;
    createElement?: (tag: string) => { innerHTML: string; textContent: string | null };
  };
  location?: { origin?: string; href?: string; search?: string; hash?: string };
  history?: { state: unknown; replaceState: (state: unknown, title: string, url: string) => void };
  navigator?: {
    onLine?: boolean;
    connection?: { saveData?: boolean; effectiveType?: string };
    storage?: {
      persisted?: () => Promise<boolean>;
      persist?: () => Promise<boolean>;
      estimate?: () => Promise<{ usage?: number; quota?: number }>;
    };
  };
}

export const host = globalThis as unknown as Host;

/** False only while the platform reports no connection; without such a signal every request is tried. */
export function isOnline(): boolean {
  return host.navigator?.onLine !== false;
}
