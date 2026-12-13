import {useState} from "react"
import {Link} from "@tanstack/react-router"
import {useQuery,useQueryClient,useMutation} from "@tanstack/react-query"
import {useAuth} from "@/lib/auth"
import {useI18n} from "@/lib/i18n"
import {supabase} from "@/integrations/supabase/client"

const copy={
pl:["Wznów naukę","Jak oceniasz szkolenie?","Ocena od 1 do 5","Co warto poprawić?","Dobrowolnie. Opinię zobaczy zespół MCA. Nie wpisuj danych osobowych.","Wyślij opinię","Dziękujemy za opinię!","Zmień opinię","Spróbuj ponownie","Opinie po szkoleniu","Liczba ocen","Średnia","Poprzednie","Następne","Sprawdź certyfikat","Numer certyfikatu","Sprawdź","Nie udało się zapisać miejsca.","Wpisz numer z dokumentu MCA.","Zapisywanie…","Kursant widzi swoje odpowiedzi. Wyniki poniżej nie zawierają nazwisk."],
nl:["Verder leren","Hoe beoordeel je de opleiding?","Score van 1 tot 5","Wat kan beter?","Vrijblijvend. Het MCA-team leest je feedback. Vermeld geen persoonsgegevens.","Feedback versturen","Bedankt voor je feedback!","Feedback aanpassen","Opnieuw proberen","Feedback na de opleiding","Aantal beoordelingen","Gemiddelde","Vorige","Volgende","Certificaat controleren","Certificaatnummer","Controleren","Je leespositie kon niet worden opgeslagen.","Vul het nummer van je MCA-certificaat in.","Opslaan…","Cursisten zien hun eigen antwoorden. Hieronder staan geen namen."],
fr:["Reprendre la formation","Comment évaluez-vous la formation ?","Note de 1 à 5","Que pouvons-nous améliorer ?","Facultatif. L’équipe MCA lira votre avis. Ne mentionnez aucune donnée personnelle.","Envoyer mon avis","Merci pour votre avis !","Modifier mon avis","Réessayer","Avis après la formation","Nombre d’avis","Moyenne","Précédents","Suivants","Vérifier un certificat","Numéro du certificat","Vérifier","Impossible d’enregistrer votre position.","Saisissez le numéro de votre certificat MCA.","Enregistrement…","Les participants voient leurs réponses. Les noms ne sont pas affichés ici."],
en:["Resume learning","How would you rate this course?","Rating from 1 to 5","What could we improve?","Optional. The MCA team will see your feedback. Please leave out personal details.","Send feedback","Thank you for your feedback!","Edit feedback","Try again","Course feedback","Ratings","Average","Previous","Next","Verify a certificate","Certificate number","Verify","Could not save your place.","Enter the number printed on the MCA certificate.","Saving…","Learners see their own answers. This report omits names."],
de:["Weiterlernen","Wie bewerten Sie die Schulung?","Bewertung von 1 bis 5","Was können wir verbessern?","Freiwillig. Das MCA-Team liest Ihre Rückmeldung. Bitte keine personenbezogenen Daten angeben.","Bewertung senden","Vielen Dank für Ihre Bewertung!","Bewertung ändern","Erneut versuchen","Kursbewertungen","Bewertungen","Durchschnitt","Zurück","Weiter","Zertifikat prüfen","Zertifikatsnummer","Prüfen","Leseposition konnte nicht gespeichert werden.","Geben Sie die Nummer des MCA-Zertifikats ein.","Speichern…","Teilnehmer sehen ihre eigenen Antworten. Hier werden keine Namen angezeigt."]
}
const btn="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-bold text-accent-foreground disabled:opacity-50"
const wrap="my-4 w-full min-w-0 space-y-3 rounded-xl border border-gold/30 bg-card p-4"
const field="w-full rounded-md border border-border bg-background px-3 py-3 text-base text-foreground"
export function useWords(){return copy[useI18n().lang]??copy.pl}
export type Place={lesson_id:string,page_no:number}
type Review={rating?:number,note?:string}
type Report={count:number,avg:number|null,rows:Array<{rating:number,note:string,date:string}>}
export async function callMca<T>(fn:string,args:Record<string,unknown>):Promise<T>{
 const db=supabase as unknown as {rpc:(name:string,params:Record<string,unknown>)=>Promise<{data:T,error:unknown}>}
 const {data,error}=await db.rpc(fn,args)
 if(error)throw error
 return data
}
export async function readPlace(uid:string){
 const db=supabase as unknown as {from:(s:string)=>{select:(s:string)=>{eq:(s:string,id:string)=>{maybeSingle:()=>Promise<{data:Place|null,error:unknown}>}}}}
 const {data,error}=await db.from("mca_safety_mark").select("lesson_id,page_no").eq("user_id",uid).maybeSingle()
 if(error)throw error
 return data
}
export function ResumeSafety({lessons}:{lessons:{id:string,title:string}[]}){
 const w=useWords(),{user}=useAuth()
 const q=useQuery({queryKey:["mca-place",user?.id],enabled:!!user,queryFn:()=>readPlace(user!.id),gcTime:0,retry:1})
 const lesson=lessons.find(x=>x.id===q.data?.lesson_id)
 return lesson?<div className={wrap}><p className="font-semibold">{lesson.title}</p><Link className={btn} to="/lekcja/$lessonId" params={{lessonId:lesson.id}}>{w[0]} →</Link></div>:null
}
export function CheckCertificate(){
 const w=useWords(),[value,set]=useState(""),[warn,warning]=useState(false)
 return <details className={wrap}><summary className="cursor-pointer font-semibold text-gold">{w[14]}</summary>
 <form className="flex flex-wrap items-end gap-3" onSubmit={e=>{e.preventDefault()
 const n=value.trim().toUpperCase()
 if(!/^MCA-[A-Z0-9][A-Z0-9-]{4,59}$/.test(n)){warning(true);return}
 window.location.assign("/certificate/"+encodeURIComponent(n))}}>
 <label className="min-w-0 flex-1 text-sm">{w[15]}<input maxLength={64} required autoComplete="off" autoCapitalize="characters" className={field} value={value} onChange={e=>{set(e.target.value);warning(false)}}/></label>
 <button type="submit" className={btn}>{w[16]}</button></form>{warn&&<p role="alert">{w[18]}</p>}</details>
}
export function CourseReview(){
 const {user}=useAuth()
 return user?<ReviewBox key={user.id} uid={user.id}/>:null
}
function ReviewBox({uid}:{uid:string}){
 const w=useWords(),cache=useQueryClient(),key=["safety-review",uid]
 const [draft,setDraft]=useState<Review|null>(null)
 const q=useQuery({queryKey:key,queryFn:()=>callMca<Review>("mca_safety_review",{_rating:null,_note:""}),gcTime:0,retry:1})
 const save=useMutation({mutationFn:(review:Review)=>callMca<Review>("mca_safety_review",{_rating:review.rating,_note:review.note??""}),
 onSuccess:data=>{cache.setQueryData(key,data);setDraft(null);void cache.invalidateQueries({queryKey:["safety-report"]})}})
 if(q.isError)return <button type="button" className={btn} onClick={()=>q.refetch()}>{w[9]} · {w[8]}</button>
 if(!q.data)return null
 if(q.data.rating&&!draft)return <div className={wrap}><p role="status">{w[6]} · {q.data.rating}/5</p><button className="underline" onClick={()=>setDraft(q.data)}>{w[7]}</button></div>
 const a=draft??q.data
 return <form className={wrap} onSubmit={e=>{e.preventDefault();if(a.rating&&!save.isPending)save.mutate(a)}}>
 <h3 className="font-bold text-gold">{w[1]}</h3>
 <fieldset disabled={save.isPending}><legend className="mb-2 text-sm">{w[2]}</legend>
 <div className="flex gap-1">{[1,2,3,4,5].map(r=><button type="button" aria-pressed={a.rating===r} key={r} className={"min-h-11 flex-1 rounded-md border px-1 text-base font-semibold "+(a.rating===r?"border-accent bg-accent text-accent-foreground":"border-border")} onClick={()=>setDraft({...a,rating:r})}>{r}</button>)}</div></fieldset>
 <label className="block text-sm">{w[3]}<textarea disabled={save.isPending} className={field} value={a.note??""} maxLength={600} rows={3} onChange={e=>setDraft({...a,note:e.target.value})}/></label>
 <p className="text-xs text-muted-foreground">{w[4]} · {a.note?.length??0}/600</p>
 <button type="submit" disabled={!a.rating||save.isPending} className={btn}>{save.isPending?w[19]:save.isError?w[8]:w[5]}</button>
 </form>
}
export function SafetyReport(){
 const w=useWords(),{user}=useAuth(),[page,move]=useState(0),[open,toggle]=useState(false)
 const q=useQuery({queryKey:["safety-report",user?.id,page],queryFn:()=>callMca<Report>("mca_safety_report",{_page:page}),enabled:open&&!!user,retry:1,gcTime:0})
 const d=q.data
 return <details className={wrap} onToggle={e=>toggle(e.currentTarget.open)}><summary className="cursor-pointer font-semibold text-gold">{w[9]}</summary>
 {q.isError?<button className={btn} onClick={()=>q.refetch()}>{w[8]}</button>:!d?<p aria-busy="true">…</p>:<>
 <p>{w[10]} {d.count} · {w[11]} {d.avg===null?"—":d.avg+"/5"}</p>
 {d.rows.map((v,i)=><div key={i} className="border-t py-2"><strong>{v.rating}/5</strong> · {new Date(v.date).toLocaleDateString()}<p className="whitespace-pre-wrap break-words">{v.note}</p></div>)}
 {page>0&&<button className={btn} onClick={()=>move(page-1)}>{w[12]}</button>} {(page+1)*10<d.count&&<button className={btn} onClick={()=>move(page+1)}>{w[13]}</button>}
 </>}</details>
}
