/** False only while the platform reports no connection; without such a signal every request is tried. */
export function isOnline(): boolean {
  return (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine !== false;
}
