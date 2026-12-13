// Runs inside the existing Academy container. Only the public price ID and checks leave it.
import {randomUUID} from "node:crypto";
const key=process.env.STRIPE_SECRET_KEY, url="https://markacentrumacademy.eu", slug="bezpieczenstwo-na-dachu"
const lookup="mca_roof_safety_59_eur_v1"
function need(ok,msg){if(!ok)throw new Error(msg)}
async function api(path,body=null,id=null){
 console.log("CHECK",path.split(/[?\/]/)[0],body?"POST":"GET")
 const headers={Authorization:"Bearer "+key}
 if(id)headers["Idempotency-Key"]=id
 const res=await fetch("https://api.stripe.com/v1/"+path,{method:body?"POST":"GET",headers,redirect:"error",signal:AbortSignal.timeout(16000),body:body?new URLSearchParams(body):null})
 const v=await res.json().catch(()=>{throw Error("unexpected stripe response "+res.status)})
 if(!res.ok){
  const code=[res.status,v.error?.type,v.error?.code,v.error?.param].filter(x=>x!=null).join(" ").replace(/[^a-zA-Z0-9_ .\[\]]/g,"").slice(0,100)
  throw new Error("stripe "+path.split(/[?\/]/)[0]+" "+code)
 }
 return v
}
async function run(){
 need(/^(sk|rk)_live_/.test(key)&&process.env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_"),"missing live configuration")
 const current=[process.env.STRIPE_PRICE_BASIC,process.env.STRIPE_PRICE_RENOVATION]
 need(current.every(x=>/^price_[a-zA-Z0-9]+$/.test(x))&&current[0]!==current[1],"existing prices")
 const list=await api("prices?lookup_keys%5B%5D="+lookup+"&expand%5B%5D=data.product").catch(e=>{
  if(!e.message.startsWith("stripe prices 403"))throw e
  console.log("PRICE_LIST_RESTRICTED")
  return {data:[],restricted:true}
 })
 need(!list.has_more&&list.data.length<=1,"check duplicate price")
 let price=list.data[0]
 if(!price){
   if(!list.restricted){
   const old=await api("prices/"+current[0])
   need(old.active&&old.livemode&&old.unit_amount===12000&&old.currency==="eur","live account verification")
   }
   price=await api("prices",{
     lookup_key:lookup,currency:"eur",unit_amount:"5900",tax_behavior:"inclusive",
     "product_data[name]":"MCA | Bezpieczeństwo na dachu · Veiligheid op het dak",
     "product_data[metadata][mca_slug]":slug,"metadata[mca_slug]":slug,"expand[]":"product"
   },lookup)
 }
 need(price.livemode&&price.active&&price.type==="one_time"&&price.unit_amount===5900&&price.currency==="eur"&&price.tax_behavior==="inclusive"&&price.lookup_key===lookup&&price.product?.active&&price.product?.metadata?.mca_slug===slug&&/^price_[a-zA-Z0-9]+$/.test(price.id)&&!current.includes(price.id),"price configuration")
 console.log("PRICE_OK",price.id)
 try{
   const hooks=await api('webhook_endpoints?limit=100')
   const hook=hooks.data.find(h=>h.status==='enabled'&&['markacentrumacademy.eu','www.markacentrumacademy.eu'].some(hn=>h.url==='https://'+hn+'/api/stripe/webhook'))
   need(hook||hooks.has_more,'no active endpoint')
   if(hook)need(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired'].every(e=>hook.enabled_events.includes('*')||hook.enabled_events.includes(e)),'check events')
   console.log(hook?'ENDPOINT_OK':'ENDPOINT_UNCONFIRMED')
 }catch(e){if(!String(e.message).startsWith("stripe webhook_endpoints 403"))throw e;console.log("ENDPOINT_READ_RESTRICTED")}
 const ref=randomUUID()
 const session=await api("checkout/sessions",{mode:"payment","line_items[0][price]":price.id,"line_items[0][quantity]":"1","adaptive_pricing[enabled]":"false",client_reference_id:ref,"metadata[integration]":"mca_catalog_probe",success_url:url+"/kurs/"+slug+"?mca_payment=return",cancel_url:url+"/kurs/"+slug,expires_at:String(Math.floor(Date.now()/1000)+2100)},'mca-safety-verify-'+ref)
 need(/^cs_live_[a-zA-Z0-9]+$/.test(session.id)&&session.client_reference_id===ref&&session.status==="open"&&session.payment_status==="unpaid","check unpaid session")
 const stop=await api("checkout/sessions/"+session.id+"/expire",{},'mca-stop-'+ref)
 need(stop.status==="expired"&&stop.payment_status==="unpaid","session expiration")
 need(session.mode==='payment'&&session.amount_total===5900&&session.currency==="eur"&&new URL(session.url).origin==="https://checkout.stripe.com","verify session total")
 console.log("LIVE_5900_EUR_SESSION_EXPIRED_UNPAID")
}
run().catch(e=>{console.log('CATALOG_STOP',/^[a-zA-Z0-9_ .\[\]]{1,145}$/.test(e.message)?e.message:'catalog unavailable');process.exitCode=1})
