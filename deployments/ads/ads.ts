// Public Google Ads destination. Purchase only, never the Page View label.
const TAG = "AW-16965870813";
const SALE = TAG + "/YaNRCJ3Qm8sdEN3J-pk_";
const PREFIX = "mca:measurement:1:";
const choice = PREFIX + "choice";
const lifetime = 7 * 86400000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type Command = (...args: unknown[]) => void;
type AdsWindow = Window & { dataLayer?: unknown[]; gtag?: Command };
const denied = {
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
  analytics_storage: "denied",
};
let loading: Promise<boolean> | undefined;
const running = new Set<string>();

function keys(): string[] {
  return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX) && uuid.test(k.slice(PREFIX.length)));
}
export function preference(): string {
  try {
    const saved = JSON.parse(localStorage.getItem(choice) || "null");
    if (saved && Date.now() < saved.until && ["yes", "no"].includes(saved.mode)) return saved.mode;
    keys().forEach((k) => localStorage.removeItem(k));
  } catch {
    return "blocked";
  }
  return "";
}
export function choose(mode: "yes" | "no"): boolean {
  try {
    if (mode === "no") {
      localStorage.removeItem(choice);
      (window as AdsWindow).gtag?.("consent", "update", denied);
      keys().forEach((k) => localStorage.removeItem(k));
      for (const pair of document.cookie.split(";")) {
        const name = pair.trim().split("=")[0] || "";
        if (/^_gcl_[a-zA-Z0-9_]+$/.test(name)) {
          for (const domain of ["", "; Domain=markacentrumacademy.eu"]) {
            document.cookie = name + "=; Max-Age=0; Path=/" + domain;
          }
        }
      }
    }
    localStorage.setItem(choice, JSON.stringify({ mode, until: Date.now() + 180 * 86400000 }));
    return true;
  } catch {
    return false;
  }
}
export function rememberOrder(order: unknown) {
  try {
    if (typeof order === "string" && uuid.test(order) && preference() === "yes") {
      localStorage.setItem(PREFIX + order, String(Date.now() + lifetime));
    }
  } catch {
    /* Measurement must never block the redirect to Stripe. */
  }
}
function publicPage() {
  const page = new URL(location.pathname, location.origin);
  const query = new URLSearchParams(location.search);
  for (const key of ["gclid", "gbraid", "wbraid", "gclsrc"]) {
    const value = query.get(key);
    if (value && /^[a-z0-9._~-]{1,512}$/i.test(value)) page.searchParams.set(key, value);
  }
  return { page_location: page.href, page_referrer: "" };
}
function loadTag(): Promise<boolean> {
  if (preference() !== "yes") return Promise.resolve(false);
  if (loading) return loading;
  const w = window as AdsWindow;
  w.dataLayer ??= [];
  const gtag: Command =
    w.gtag ??
    function () {
      w.dataLayer!.push(arguments);
    };
  w.gtag = gtag;
  gtag("consent", "default", denied);
  gtag("consent", "update", { ...denied, ad_storage: "granted", ad_user_data: "granted" });
  gtag("js", new Date());
  gtag("config", TAG, {
    ...publicPage(),
    send_page_view: false,
    allow_ad_personalization_signals: false,
    allow_enhanced_conversions: false,
    allow_google_signals: false,
  });
  loading = new Promise<boolean>((resolve) => {
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + TAG;
    const fail = () => {
      loading = undefined;
      script.remove();
      resolve(false);
    };
    const timeout = setTimeout(fail, 15000);
    script.onload = () => {
      clearTimeout(timeout);
      resolve(true);
    };
    script.onerror = () => {
      clearTimeout(timeout);
      fail();
    };
    document.head.appendChild(script);
  });
  return loading;
}
async function report(key: string, token: string, signal: AbortSignal) {
  const id = key.slice(PREFIX.length);
  if (running.has(id) || signal.aborted || preference() !== "yes") return;
  if (!(Number(localStorage.getItem(key)) > Date.now())) {
    localStorage.removeItem(key);
    return;
  }
  running.add(id);
  try {
    const response = await fetch("/api/academy/checkout", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, "X-MCA-Receipt": id },
      body: "{}",
    });
    if (response.status === 404) {
      localStorage.removeItem(key);
      return;
    }
    if (response.status !== 200) return;
    const sale = await response.json();
    if (
      sale?.transaction_id !== id ||
      sale.currency !== "EUR" ||
      !Number.isFinite(sale.value) ||
      sale.value <= 0 ||
      signal.aborted ||
      preference() !== "yes" ||
      !localStorage.getItem(key)
    )
      return;
    const gtag = (window as AdsWindow).gtag;
    if (!gtag) return;
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 8000);
      gtag("event", "conversion", {
        ...publicPage(),
        send_to: SALE,
        transaction_id: id,
        currency: "EUR",
        value: sale.value,
        event_callback: () => {
          clearTimeout(timeout);
          try {
            localStorage.removeItem(key);
          } finally {
            resolve();
          }
        },
      });
    });
  } finally {
    running.delete(id);
  }
}
export function measure(token?: string) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: number | undefined;
  let index = 0;
  const retry = [2500, 5000, 10000, 20000, 45000, 90000, 180000];
  async function check() {
    if (signal.aborted || preference() !== "yes") return;
    try {
      if ((await loadTag()) && token && !signal.aborted) {
        for (const key of keys()) {
          const task = () => report(key, token, signal);
          if (navigator.locks) await navigator.locks.request(key, task);
          else await task();
        }
      }
    } catch {
      /* Retry temporary failures without logging identifiers or credentials. */
    }
    if (token && !signal.aborted && index < retry.length && preference() === "yes" && keys().length) {
      timer = window.setTimeout(() => void check().catch(() => {}), retry[index++]);
    }
  }
  void check().catch(() => {});
  return () => {
    controller.abort();
    window.clearTimeout(timer);
  };
}
