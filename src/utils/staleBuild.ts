/**
 * After a deploy, a tab opened earlier still asks for the old code files (e.g. LeaveModule-<oldhash>.js). If one is gone,
 * reload once to pick up the new build instead of leaving a blank screen. The guard stops reload loops.
 */
const KEY = 'amaavigo_stale_reload_at';
const GAP_MS = 30_000;

export function isChunkLoadError(err: unknown): boolean {
  const m = String((err as any)?.message || err || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Expected a JavaScript.*MIME type|ChunkLoadError|Unable to preload CSS/i.test(m);
}

/** Reloads the page unless it already did so in the last 30 seconds. Returns true when a reload was started. */
export function reloadForNewBuild(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < GAP_MS) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* storage blocked: still reload once */
  }
  window.location.reload();
  return true;
}

/** Vite fires this when a dynamic import or its CSS fails to load. */
export function watchForStaleBuild(): void {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForNewBuild()) event.preventDefault();
  });
}
