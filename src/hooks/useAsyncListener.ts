import { useEffect, type DependencyList } from "react";

/**
 * Subscribes an async event listener for the lifetime of an effect.
 *
 * Tauri's `listen` resolves asynchronously, so an effect that keeps its unlisten fn in a local
 * variable misses a cleanup that runs before the promise settles (React StrictMode's remount in
 * development, Fast Refresh). The leaked listener then handles every event a second time, which
 * turns one dropped file into two cards.
 */
export function useAsyncListener(
  subscribe: () => Promise<() => void>,
  deps: DependencyList
): void {
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void subscribe().then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
    // Only `deps` decide when to resubscribe, exactly like the effects this replaces.
  }, deps);
}
