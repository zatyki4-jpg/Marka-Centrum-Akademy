import {randomUUID} from "node:crypto"
const origin="https://markacentrumacademy.eu",slug="bezpieczenstwo-na-dachu",key=process.env.STRIPE_SECRET_KEY
const target=origin+"/kurs/"+slug
function requireOK(ok,msg){ if(!ok)throw new Error(msg) }
async function api(path,body=null,id=""){
 const headers={Authorization:"Bearer "+key}
 if(id)headers["Idempotency-Key"]=id
 const res=await fetch("https://api.stripe.com/v1/"+path,{method:body?"POST":"GET",headers,redirect:"error",signal:AbortSignal.timeout(20000),body:body?new URLSearchParams(body):null})
 const v=await res.json()
 if(!res.ok){
  const code=[res.status,v.error?.type,v.error?.code,v.error?.param].filter(x=>x!=null).join(" ").replace(/[^a-zA-Z0-9_ .\[\]]/g,"").slice(0,98)
  throw new Error("stripe "+path.split(/[?\/]/)[0]+" "+code)
 }
 return v
}
async function probe(input){
 const ref=randomUUID()
 const fields=input.startsWith('price_')?{"line_items[0][price]":input}:{
 "line_items[0][price_data][currency]":"eur","line_items[0][price_data][unit_amount]":"5900","line_items[0][price_data][tax_behavior]":"inclusive",
 ...(input.startsWith('prod_')?{"line_items[0][price_data][product]":input}:{"line_items[0][price_data][product_data][name]":"MCA | Bezpieczeństwo na dachu · Veiligheid op het dak","line_items[0][price_data][product_data][metadata][mca_slug]":slug})}
 const s=await api("checkout/sessions",{mode:"payment","line_items[0][quantity]":"1",...fields,"adaptive_pricing[enabled]":"false",client_reference_id:ref,"metadata[integration]":"mca_catalog_probe",success_url:target+"?mca_payment=return",cancel_url:target,expires_at:String(Math.floor(Date.now()/1000)+2100),"expand[]":"line_items"},'mca-safety-verify-'+ref)
 requireOK(/^cs_live_[a-zA-Z0-9]+$/.test(s.id)&&s.client_reference_id===ref&&s.status==="open"&&s.payment_status==="unpaid","check unpaid session")
 const item=s.line_items?.data?.[0]
 if(/^prod_[a-zA-Z0-9]+$/.test(item?.price?.product))console.log("PRODUCT",item.price.product)
 const stop=await api("checkout/sessions/"+s.id+"/expire",{},'mca-stop-'+ref)
 requireOK(stop.status==="expired"&&stop.payment_status==="unpaid","session expiration")
 requireOK(s.mode==='payment'&&s.livemode&&s.amount_total===5900&&s.currency==="eur"&&new URL(s.url).origin==="https://checkout.stripe.com"&&s.line_items?.data.length===1&&item?.price?.type==="one_time"&&item.price.unit_amount===5900&&item.quantity===1,"verify total")
 requireOK(input.startsWith('price_')?item.price.id===input:input==='inline'||item.price.product===input,'line item identity')
 console.log("CHECKOUT_OK_5900_EUR_EXPIRED_UNPAID")
 return item.price.product
}
async function main(){
 requireOK(/^(sk|rk)_live_/.test(key)&&process.env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_"),"missing configuration")
 const current=[process.env.STRIPE_PRICE_BASIC,process.env.STRIPE_PRICE_RENOVATION]
 const input=process.argv[2]
 requireOK(!current.includes(input)&&(/^(price|prod)_[a-zA-Z0-9]+$/.test(input)||input==='inline'),'configuration')
 try{
   const hooks=await api('webhook_endpoints?limit=100')
   const hook=hooks.data.find(h=>h.status==='enabled'&&['markacentrumacademy.eu','www.markacentrumacademy.eu'].some(hn=>h.url==='https://'+hn+'/api/stripe/webhook'))
   requireOK(hook||hooks.has_more,'no active endpoint')
   if(hook)requireOK(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired'].every(e=>hook.enabled_events.includes('*')||hook.enabled_events.includes(e)),'check events')
   console.log(hook?'ENDPOINT_OK':'ENDPOINT_UNCONFIRMED')
 }catch(e){if(!String(e.message).startsWith("stripe webhook_endpoints 403"))throw e;console.log("ENDPOINT_READ_RESTRICTED")}
 const product=await probe(input)
 if(input==='inline'){
  requireOK(/^prod_[a-zA-Z0-9]+$/.test(product),'catalog item')
  await probe(product)
 }
 console.log("CONFIG_OK",input==='inline'?product:input)
}
main().catch(e=>{console.log('SESSION_STOP',/^[a-zA-Z0-9_ .\[\]]{1,140}$/.test(e.message)?e.message:'session unavailable');process.exitCode=1})
