import { useEffect, useRef, useState } from "react";
import { loadProviderScript, type ProviderScript } from "@/lib/provider-script";

/**
 * Loads a provider's embed script once the element holding `embedRef` is close
 * to the viewport. Render the embed markup while loading too: providers only
 * process markup that exists when their script runs. `onScriptLoad` must be a
 * stable function; if it throws, the embed counts as failed.
 */
export function useProviderEmbed(provider: ProviderScript, onScriptLoad?: () => void) {
  const [inView, setInView] = useState(false);
  const [scriptState, setScriptState] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  const embedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = embedRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "400px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inView) return;
    let cancelled = false;
    setScriptState('loading');

    loadProviderScript(provider)
      .then(() => {
        if (cancelled) return;
        onScriptLoad?.();
        setScriptState('loaded');
      })
      .catch(() => {
        if (!cancelled) setScriptState('error');
      });

    return () => { cancelled = true; };
  }, [inView, provider, onScriptLoad]);

  return { embedRef, inView, scriptState };
}
