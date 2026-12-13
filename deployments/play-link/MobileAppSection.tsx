import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { isPlayPurchaseSurface } from "@/lib/mca-purchase-surface";

const copy = {
  pl: {
    eyebrow: "MCA W TELEFONIE",
    title: "Twoje kursy zawsze pod ręką.",
    body: "Pobierz aplikację na Androida. Zaloguj się na swoje konto, żeby wrócić do zakupionych kursów.",
    store: "Pobierz Marka Centrum Academy z Google Play",
    install: "Skrót na ekranie głównym",
    close: "Ukryj instrukcję",
    android: "Android / Samsung",
    androidSteps:
      "Otwórz tę stronę w Chrome → menu ⋮ → Dodaj do ekranu głównego. Jeśli przeglądarka zaproponuje instalację, postępuj zgodnie z jej instrukcjami.",
    ios: "iPhone / iPad",
    iosSteps: "Otwórz tę stronę w Safari → Udostępnij → Do ekranu początkowego.",
    note: "Skrót otwiera wersję internetową. To samo konto i zakupione kursy.",
  },
  nl: {
    eyebrow: "MCA OP JE TELEFOON",
    title: "Je cursussen binnen handbereik.",
    body: "Download de Android-app en meld je aan met je bestaande account om je cursussen te openen.",
    store: "Download Marka Centrum Academy via Google Play",
    install: "Snelkoppeling op het startscherm",
    close: "Instructies verbergen",
    android: "Android / Samsung",
    androidSteps:
      "Open deze pagina in Chrome → menu ⋮ → Toevoegen aan startscherm. Als de browser installatie aanbiedt, volg dan de instructies.",
    ios: "iPhone / iPad",
    iosSteps: "Open deze pagina in Safari → Deel → Zet op beginscherm.",
    note: "De snelkoppeling opent de webversie. Hetzelfde account en je aangekochte cursussen.",
  },
  fr: {
    eyebrow: "MCA SUR VOTRE TÉLÉPHONE",
    title: "Vos cours à portée de main.",
    body: "Téléchargez l’application Android et connectez-vous à votre compte pour retrouver vos cours.",
    store: "Télécharger Marka Centrum Academy sur Google Play",
    install: "Raccourci sur l’écran d’accueil",
    close: "Masquer les instructions",
    android: "Android / Samsung",
    androidSteps:
      "Ouvrez cette page dans Chrome → menu ⋮ → Ajouter à l’écran d’accueil. Si le navigateur propose une installation, suivez ses instructions.",
    ios: "iPhone / iPad",
    iosSteps: "Ouvrez cette page dans Safari → Partager → Sur l’écran d’accueil.",
    note: "Le raccourci ouvre la version web. Même compte et mêmes cours achetés.",
  },
  en: {
    eyebrow: "MCA ON YOUR PHONE",
    title: "Your courses, close at hand.",
    body: "Get the Android app and sign in with your existing account to continue your courses.",
    store: "Get Marka Centrum Academy on Google Play",
    install: "Home screen shortcut",
    close: "Hide instructions",
    android: "Android / Samsung",
    androidSteps:
      "Open this page in Chrome → menu ⋮ → Add to Home screen. If the browser offers installation, follow its instructions.",
    ios: "iPhone / iPad",
    iosSteps: "Open this page in Safari → Share → Add to Home Screen.",
    note: "The shortcut opens the web version. The same account and purchased courses.",
  },
  de: {
    eyebrow: "MCA AUF DEINEM SMARTPHONE",
    title: "Deine Kurse immer griffbereit.",
    body: "Lade die Android-App herunter und melde dich mit deinem Konto an, um deine Kurse fortzusetzen.",
    store: "Marka Centrum Academy bei Google Play herunterladen",
    install: "Verknüpfung zum Startbildschirm",
    close: "Anleitung ausblenden",
    android: "Android / Samsung",
    androidSteps:
      "Öffne diese Seite in Chrome → Menü ⋮ → Zum Startbildschirm hinzufügen. Falls der Browser eine Installation anbietet, folge den Anweisungen.",
    ios: "iPhone / iPad",
    iosSteps: "Öffne diese Seite in Safari → Teilen → Zum Home-Bildschirm.",
    note: "Die Verknüpfung öffnet die Webversion. Dasselbe Konto und deine gekauften Kurse.",
  },
};

const playURL = "https://play.google.com/store/apps/details?id=eu.markacentrumacademy.app";

function usePlayContext() {
  const { lang } = useI18n();
  const locale = Object.hasOwn(copy, lang) ? (lang as keyof typeof copy) : "en";
  const [native, setNative] = useState(false);
  useEffect(() => {
    setNative(isPlayPurchaseSurface());
  }, []);
  return { native, locale, c: copy[locale] };
}

export function PlayLogoLink({ children }: { children: ReactNode }) {
  const { native, c } = usePlayContext();
  if (native) return <>{children}</>;
  return (
    <a
      href={playURL}
      aria-label={c.store}
      title={c.store}
      className="mx-auto block w-fit max-w-full rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold"
    >
      {children}
    </a>
  );
}

export default function MobileAppSection() {
  const { native, locale, c } = usePlayContext();
  const [open, setOpen] = useState(false);
  if (native) return null;
  return (
    <section id="aplikacja" aria-labelledby="mca-app-title" className="bg-ink px-4 pb-10 pt-2 sm:pb-14">
      <div className="mx-auto max-w-4xl rounded-2xl border border-gold/30 bg-white/5 px-4 py-3 text-white sm:px-7 sm:py-5">
        <div className="flex flex-col items-center gap-3 text-center sm:flex-row sm:gap-6 sm:text-left">
          <a
            href={playURL}
            aria-label={c.store}
            className="block w-full max-w-[218px] shrink-0 rounded-xl transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
          >
            <img
              src={`/mca-play/${locale}.png`}
              width={646}
              height={250}
              className="block h-auto w-full"
              alt={c.store}
              loading="eager"
            />
          </a>
          <div className="min-w-0">
            <p className="text-xs font-bold tracking-widest text-gold">{c.eyebrow}</p>
            <h2 id="mca-app-title" className="mt-1 text-xl font-bold sm:text-2xl">
              {c.title}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-white/85">{c.body}</p>
            <button
              type="button"
              aria-expanded={open}
              aria-controls="mca-phone-instructions"
              onClick={() => setOpen(!open)}
              className="mt-1 min-h-11 text-sm font-medium text-gold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
            >
              {open ? c.close : c.install}
            </button>
          </div>
        </div>
        {open && (
          <div
            id="mca-phone-instructions"
            className="mt-5 space-y-4 rounded-xl border border-white/15 bg-black/20 p-5 text-sm leading-relaxed"
          >
            <div>
              <h3 className="font-bold text-gold">{c.android}</h3>
              <p className="mt-1 text-white/85">{c.androidSteps}</p>
            </div>
            <div>
              <h3 className="font-bold text-gold">{c.ios}</h3>
              <p className="mt-1 text-white/85">{c.iosSteps}</p>
            </div>
            <p className="border-t border-white/15 pt-3 text-xs text-white/65">{c.note}</p>
          </div>
        )}
      </div>
    </section>
  );
}
