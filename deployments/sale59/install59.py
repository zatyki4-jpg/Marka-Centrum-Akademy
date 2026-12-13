"""Install into a private copy of MCA. Only the server knows the safety product mapping."""
from pathlib import Path
import re,json
def check(ok,msg):
 if not ok: raise ValueError(msg)
def once(s,old,new):
 check(s.count(old)==1,'Source mismatch '+old[:46])
 return s.replace(old,new,1)
def migrate(defs,cid):
 check(re.fullmatch('[a-f0-9-]{36}',cid),'invalid id')
 prep,apply=defs
 check('mca_prepare_checkout' in prep and 'mca_apply_checkout_event' in apply,'SQL names')
 prep=once(prep,"'f166433e-5157-4341-9a38-800c62795ebd')","'f166433e-5157-4341-9a38-800c62795ebd','"+cid+"')")
 prep=once(prep,"price_cents=12000","price_cents=(CASE WHEN p_course_id='"+cid+"' THEN 5900 ELSE 12000 END)")
 prep=once(prep,"WHERE r.user_id=p_user_id AND c.code=","WHERE p_course_id<>'"+cid+"' AND r.user_id=p_user_id AND c.code=")
 apply=once(apply,"p_amount IS DISTINCT FROM 12000","p_amount IS DISTINCT FROM (CASE WHEN p_course_id='"+cid+"' THEN 5900 ELSE 12000 END)")
 return prep.rstrip('; \n')+';\n'+apply.rstrip('; \n')+""";
CREATE OR REPLACE FUNCTION public.mca_safety_pending(p_user_id uuid,p_live boolean) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $s$
 SELECT jsonb_build_object('order_id',id,'session_id',session_id,'slug',slug,'status',status)
 FROM public.mca_checkout_orders WHERE user_id=p_user_id AND course_id='"""+cid+"""'::uuid AND live=p_live
 AND status IN ('pending','processing') AND session_id IS NOT NULL ORDER BY created_at DESC LIMIT 1
$s$;
REVOKE ALL ON FUNCTION public.mca_safety_pending(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mca_safety_pending(uuid,boolean) TO service_role;
NOTIFY pgrst,'reload schema';
"""
def patch(root,cid,product):
 check(re.fullmatch('(?:prod|price)_[A-Za-z0-9]+',product) and re.fullmatch('[a-f0-9-]{36}',cid),'Catalog entry')
 src=root/'src'
 def file(path):
  p=src/path
  check(p.is_file() and p.resolve()==p,'source file '+path)
  return p
 server=file('lib/mca-checkout.server.ts')
 s=server.read_text()
 s=once(s,'const basic =','const safety = "'+cid+'";\nconst safetyItem = "'+product+'";\nconst basic =')
 s=once(s,'body?.courseId === renovation ?', 'body?.courseId === renovation || body?.courseId === safety ?')
 s=once(s,'const price = courseId === basic','const isSafety = courseId === safety;\n    const price = isSafety ? safetyItem : courseId === basic')
 s=once(s,'!/^price_[A-Za-z0-9]+$/.test(price)','!(isSafety ? /^(price|prod)_[A-Za-z0-9]+$/ : /^price_[A-Za-z0-9]+$/).test(price)')
 s=once(s,'    // A rotation', '''    const verifyOnly = isSafety && request.headers.get("X-MCA-Safety-Status") === "1";
    // A rotation''')
 s=once(s,'const order: Reservation = await mcaRpc<Reservation>("mca_prepare_checkout", {','''const order = verifyOnly
        ? await mcaRpc<Reservation | null>("mca_safety_pending", {p_user_id:userId,p_live:live})
        : await mcaRpc<Reservation>("mca_prepare_checkout", {''')
 s=once(s,'      if (order.status === "already_enrolled" || order.status === "processing")', '''      if (!order || (verifyOnly && !order.session_id)) return reply({status:"unavailable"});
      const settling = isSafety && order.status==="processing" && !!order.session_id;
      if (order.status === "already_enrolled" || (order.status === "processing" && !settling))''')
 s=once(s,'if (order.status !== "pending" ||','if ((!settling && order.status !== "pending") ||')
 s=once(s,'          mode: "payment", "line_items[0][quantity]": "1", "line_items[0][price]": price,','''          mode: "payment", "line_items[0][quantity]": "1",''')
 s=once(s,'        session = await stripeSession(key, null, form, order.order_id);','''        if (isSafety && price.startsWith("prod_")) {
          form.set("line_items[0][price_data][product]",price);
          form.set("line_items[0][price_data][unit_amount]","5900");
          form.set("line_items[0][price_data][currency]","eur");
          form.set("line_items[0][price_data][tax_behavior]","inclusive");
        } else form.set("line_items[0][price]",price);
        session = await stripeSession(key, null, form, order.order_id);''')
 s=once(s,'session.amount_total !== 12000','session.amount_total !== (isSafety ? 5900 : 12000)')
 s=once(s,'      if (!order.session_id) await mcaRpc','''      if (isSafety && order.session_id && session.id !== order.session_id) throw new Error("Session mismatch");
      if (!order.session_id) await mcaRpc''')
 s=once(s,'      if (session.status === "complete") return reply({ status: "processing" });','''      if (isSafety && session.status==="complete" && order.session_id) {
        const paid = session as StripeSession & {payment_status:string; payment_intent:string};
        if (paid.payment_status==="paid" && typeof paid.payment_intent==="string" && /^pi_[A-Za-z0-9]+$/.test(paid.payment_intent)) {
          await mcaRpc("mca_apply_checkout_event", {p_order_id:order.order_id,p_user_id:userId,p_course_id:courseId,
            p_session_id:paid.id,p_live:live,p_state:"paid",p_payment_intent:paid.payment_intent,p_amount:paid.amount_total,
            p_currency:paid.currency,p_paid_at:new Date().toISOString()});
          return reply({status:"already_enrolled"});
        }
      }
      if (session.status === "complete" || settling || verifyOnly) return reply({ status: "processing" });''')
 s=once(s,'proof.course !== basic && proof.course !== renovation','proof.course !== basic && proof.course !== renovation && proof.course !== safety')
 server.write_text(s)
 hook=file('lib/mca-webhook.server.ts')
 s=once(hook.read_text(),'  const paid = state === "paid";','  const paid = state === "paid";\n  const expectedCents = courseId === "'+cid+'" ? 5900 : 12000;')
 s=once(s,'session["amount_total"] !== 12000','session["amount_total"] !== expectedCents')
 s=once(s,'p_amount: paid ? 12000 : null','p_amount: paid ? expectedCents : null')
 hook.write_text(s)
 co=file('components/CourseCheckout.tsx')
 s=once(co.read_text(),'  const next = "/kurs/"', '''  useEffect(() => {
    if (slug !== "bezpieczenstwo-na-dachu" || !web || !user || !pending || enrollment.data) return;
    let active=true;
    async function reconcile() {
      try {
        const {data}=await supabase.auth.getSession();
        if (!active || !data.session || data.session.user.id!==user?.id) return;
        const res=await fetch("/api/academy/checkout",{method:"POST",
          headers:{"Content-Type":"application/json","Authorization":"Bearer "+data.session.access_token,"X-MCA-Safety-Status":"1"},
          body:JSON.stringify({courseId})});
        if(active && res.ok && (await res.json()).status==="already_enrolled") await enrollment.refetch();
      } catch { /* The ordinary enrollment poll and retry button stay available. */ }
    }
    const timers=[1500,10000,30000].map(delay=>window.setTimeout(reconcile,delay));
    return ()=>{active=false;timers.forEach(id=>window.clearTimeout(id))};
  },[user?.id,slug,courseId,web,pending,enrollment.data]);
  const next = "/kurs/"''')
 co.write_text(s)
 card=file('components/SafetyCourse.tsx')
 s=card.read_text()
 s=once(s,'<p className="text-xs text-muted-foreground">{c.status}</p>','<p className="text-xs text-muted-foreground">{c.price}</p>')
 s=once(s,'<p role="status" className="rounded-md bg-accent/10 p-3 font-semibold">{c.status}</p><p className="text-sm text-muted-foreground">{c.statusText}</p>','<CourseCheckout courseId="'+cid+'" slug="bezpieczenstwo-na-dachu" />')
 s,n=re.subn(r', status: "[^"]*", statusText: "[^"]*", program:',', program:',s)
 check(n==5 and 'c.status' not in s,'Public course languages')
 s=once(s,'{!entry.allowed && <aside className="h-fit space-y-4 rounded-xl border border-gold/30 p-6">','{!entry.allowed && <aside data-mca-sale="safety-59" className="order-first h-fit space-y-4 rounded-xl border border-gold/30 p-6 lg:order-last">')
 card.write_text('import {CourseCheckout} from "@/components/CourseCheckout";\n'+s)
