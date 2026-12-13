import { useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { isPlayPurchaseSurface } from "@/lib/mca-purchase-surface";
import { preference, choose, measure } from "@/lib/mca-ads";

const copy = {
  pl: [
    "Pomiar reklam",
    "Czy pozwalasz MCA używać plików cookie i pamięci przeglądarki do pomiaru reklam Google? Google otrzyma identyfikatory kliknięć, ID zamówienia, kwotę i walutę. Bez personalizacji reklam. Możesz odmówić lub zmienić decyzję w każdej chwili.",
    "Odrzucam",
    "Zgadzam się",
    "Prywatność",
  ],
  nl: [
    "Advertentiemeting",
    "Mag MCA cookies en browseropslag gebruiken om Google Ads te meten? Google ontvangt klik-ID’s, bestelnummer, bedrag en valuta. Geen gepersonaliseerde advertenties. Je kunt op elk moment weigeren of je keuze wijzigen.",
    "Weigeren",
    "Toestaan",
    "Privacy",
  ],
  fr: [
    "Mesure publicitaire",
    "MCA peut-elle utiliser des cookies et le stockage du navigateur pour mesurer Google Ads ? Google reçoit les identifiants de clic, le numéro de commande, le montant et la devise. Sans publicité personnalisée. Vous pouvez refuser ou changer d’avis à tout moment.",
    "Refuser",
    "Accepter",
    "Confidentialité",
  ],
  de: [
    "Werbemessung",
    "Darf MCA Cookies und Browserspeicher für die Messung von Google Ads verwenden? Google erhält Klick-IDs, Bestellnummer, Betrag und Währung. Keine personalisierte Werbung. Sie können jederzeit ablehnen oder Ihre Wahl ändern.",
    "Ablehnen",
    "Zustimmen",
    "Datenschutz",
  ],
  en: [
    "Ad measurement",
    "May MCA use cookies and browser storage to measure Google Ads? Google receives click IDs, order ID, amount and currency. No personalised ads. You can decline or change your choice at any time.",
    "Decline",
    "Allow",
    "Privacy",
  ],
} as const;

export function AdsConsent() {
  const { lang } = useI18n();
  const { session } = useAuth();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [mode, setMode] = useState("off");
  const [edit, setEdit] = useState(false);
  const [label, body, no, yes, privacy] = copy[lang] ?? copy.en;
  const token = session?.access_token;
  const eligible = /^\/(?:katalog\/?|kurs\/[a-z0-9-]+\/?)?$/.test(path);
  useEffect(() => {
    if (
      !["https://markacentrumacademy.eu", "https://www.markacentrumacademy.eu"].includes(location.origin) ||
      isPlayPurchaseSurface()
    )
      return;
    const sync = () => setMode(preference());
    sync();
    const changed = () => {
      if (preference() !== "yes" && document.querySelector('script[src*="googletagmanager.com/gtag/js"]')) {
        location.reload();
        return;
      }
      sync();
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  useEffect(() => {
    if (
      mode !== "yes" ||
      !eligible ||
      isPlayPurchaseSurface() ||
      /(?:access_token|refresh_token|token_hash|code|email)=/i.test(location.search + location.hash)
    )
      return;
    return measure(token);
  }, [mode, token, eligible, path]);
  if (!eligible || mode === "off" || mode === "blocked") return null;
  const select = (next: "yes" | "no") => {
    const saved = choose(next);
    if (mode === "yes" && next === "no") {
      location.reload();
      return;
    }
    setMode(saved ? next : "blocked");
    setEdit(false);
  };
  if (mode && !edit)
    return (
      <button
        type="button"
        className="fixed bottom-2 left-2 z-40 rounded bg-background px-2 py-1 text-xs underline"
        onClick={() => setEdit(true)}
      >
        {label}
      </button>
    );
  const style = "rounded border px-3 py-2 text-sm font-medium";
  return (
    <section
      aria-label={label}
      className="fixed bottom-3 left-3 right-3 z-50 max-h-[75vh] max-w-md overflow-auto rounded-xl border bg-background p-4 text-foreground shadow-xl"
    >
      <strong>{label}</strong>
      <p className="my-2 text-sm">
        {body}{" "}
        <a className="underline" href="/privacy" target="_blank" rel="noopener noreferrer">
          {privacy}
        </a>
      </p>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className={style} onClick={() => select("no")}>
          {no}
        </button>
        <button type="button" className={style} onClick={() => select("yes")}>
          {yes}
        </button>
      </div>
    </section>
  );
}
