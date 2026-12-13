import { Link } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { useAuth, useIsAdmin } from "@/lib/auth"
import { useI18n } from "@/lib/i18n"
import { withPromoAccess } from "@/lib/promo/access"
import { accessStatus } from "@/lib/format"
import { supabase } from "@/integrations/supabase/client"

const slug = "bezpieczenstwo-na-dachu"
const words = {
  pl: ["Dostęp administratora","Otwórz materiały","Bezpieczeństwo na dachu"],
  nl: ["Beheerderstoegang","Open lesmateriaal","Veiligheid op het dak"],
  fr: ["Accès administrateur","Ouvrir les supports","Sécurité sur toiture"],
  en: ["Administrator access","Open course materials","Roof safety"],
  de: ["Administratorzugang","Lernmaterial öffnen","Sicherheit auf dem Dach"]
} as const
export function safetyAdminLabel(lang: string) {
  return (words[lang as keyof typeof words] ?? words.pl)[0]
}
function useEntry() {
  const {user} = useAuth()
  const {isAdmin} = useIsAdmin()
  const {lang} = useI18n()
  const labels = words[lang] ?? words.pl
  return {user,admin:!!user && !!isAdmin,labels}
}
const button = "inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-5 py-3 text-center text-sm font-bold text-accent-foreground hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4"
export function SafetyPanelEntry(){
  const {admin,labels} = useEntry()
  if (!admin) return null
  return <section className="my-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gold/40 bg-card p-5">
    <div><p className="text-xs font-semibold uppercase tracking-wide text-gold">{labels[0]}</p>
    <h2 className="mt-1 text-lg font-bold">{labels[2]}</h2></div>
    <Link className={button} to="/panel/kurs/$slug" params={{slug}}>{labels[1]}</Link>
  </section>
}
export function useSafetyEntry(){
  const {user,admin,labels}=useEntry()
  const {data} = useQuery({
    queryKey: ["safety-entry-15",user?.id],
    enabled: !!user && !admin,
    retry: 1,
    gcTime: 0,
    queryFn: async () => {
      if (!user) return false
      const course = await supabase.from("courses").select("id").eq("slug",slug).eq("is_published",true).maybeSingle()
      if (course.error) throw course.error
      if (!course.data) return false
      const row = await supabase.from("enrollments")
        .select("status, activation_date, expiry_date, promo_access")
        .eq("user_id",user.id).eq("course_id",course.data.id).maybeSingle()
      if(row.error) throw row.error
      return accessStatus(await withPromoAccess(row.data,course.data.id))==="active"
    }
  })
  const allowed = !!user && (admin || data === true)
  const link = allowed ? <Link className={button} to="/panel/kurs/$slug" params={{slug}}>{labels[1]}</Link> : null
  return {link,admin,allowed,labels}
}
