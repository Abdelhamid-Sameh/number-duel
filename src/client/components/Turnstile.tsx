import { useEffect, useEffectEvent, useRef } from "react";

interface TurnstileApi {
  render(container: HTMLElement, options: Record<string, unknown>): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<TurnstileApi> | null = null;

/** Loaded only on the page that needs it, so solo mode never contacts anyone. */
function loadTurnstile(): Promise<TurnstileApi> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.onload = () => resolve(window.turnstile!);
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("Turnstile did not load"));
    };
    document.head.append(script);
  });
  return loading;
}

interface Props {
  language: string;
  onToken: (token: string | null) => void;
  onFail: () => void;
}

/** Cloudflare's bot check. A token works once: give this a new `key` to get another. */
export function Turnstile({ language, onToken, onFail }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const report = useEffectEvent(onToken);
  const fail = useEffectEvent(onFail);

  useEffect(() => {
    let widget: string | null = null;
    let gone = false;
    loadTurnstile().then(
      (api) => {
        if (gone || !container.current) return;
        widget = api.render(container.current, {
          sitekey: import.meta.env.VITE_TURNSTILE_SITE_KEY as string,
          language,
          callback: (token: string) => report(token),
          "expired-callback": () => report(null),
          "error-callback": () => fail(),
        });
      },
      () => fail(),
    );
    return () => {
      gone = true;
      if (widget !== null) window.turnstile?.remove(widget);
    };
  }, [language]);

  return <div ref={container} className="turnstile" />;
}
