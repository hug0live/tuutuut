import { useEffect, useRef } from "react";

type UsePollingOptions = {
  enabled?: boolean;
  immediate?: boolean;
};

export function usePolling(
  callback: () => void | Promise<void>,
  intervalMs: number,
  options: UsePollingOptions = {}
): void {
  const { enabled = true, immediate = true } = options;
  const savedCallback = useRef(callback);
  const running = useRef(false);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    let disposed = false;
    let timeoutId: number | undefined;
    const runCallback = async () => {
      window.clearTimeout(timeoutId);
      if (disposed) return;
      if (running.current || document.visibilityState === "hidden" || !navigator.onLine) {
        timeoutId = window.setTimeout(runCallback, intervalMs);
        return;
      }
      running.current = true;
      try {
        await savedCallback.current();
      } catch (error) {
        console.warn("Actualisation indisponible.", error);
      } finally {
        running.current = false;
        if (!disposed) {
          window.clearTimeout(timeoutId);
          timeoutId = window.setTimeout(runCallback, intervalMs);
        }
      }
    };

    if (immediate) {
      runCallback();
    } else {
      timeoutId = window.setTimeout(runCallback, intervalMs);
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        runCallback();
      }
    };

    window.addEventListener("focus", runCallback);
    window.addEventListener("online", runCallback);
    window.addEventListener("pageshow", runCallback);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      disposed = true;
      window.clearTimeout(timeoutId);
      window.removeEventListener("focus", runCallback);
      window.removeEventListener("online", runCallback);
      window.removeEventListener("pageshow", runCallback);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [enabled, immediate, intervalMs]);
}
