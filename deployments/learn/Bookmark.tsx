import {useEffect,useRef,useState,useMemo} from "react"
import {callMca,useWords} from "./SafetyTools"
import {useQueryClient} from "@tanstack/react-query"

// A sandboxed document reports only a section index. No form values or answers leave it.
export function insertMarker(html:string,position:number){
 const start=Number.isInteger(position)&&position>=0&&position<=24?position:0
 const bridge=`<script>(function(){
 const start=${start}
 let last=-1
 function send(n){
  if(last===n)return
  last=n
  parent.postMessage({kind:"mca-section-16",page:n},"*")
 }
 if(typeof render==="function"){
  const previousRender=render
  render=function(...args){
   const value=previousRender(...args)
   send(extraPage>=0?10+extraPage:tab===3?4+formIndex:tab===4?7:stage)
   return value
  }
  if(start>=10&&start<=15)openPage(start-10,start===15?-1:mod)
  else if(start>=4&&start<=6){formIndex=start-4;go(3)}
  else if(start===7)go(4)
  else if(start===1||start===2)lesson(mod,start)
  else render()
 }else{
  const parts=[...document.querySelectorAll("article,details")]
  if(start&&parts[start])parts[start].scrollIntoView()
  let timer
  function report(){let n=0;parts.forEach((part,i)=>{if(part.getBoundingClientRect().top<=innerHeight*.28)n=i});send(n)}
  addEventListener("scroll",()=>{clearTimeout(timer);timer=setTimeout(report,200)},{passive:true})
  send(start)
 }
})()</script>`
 return html.replace(/<\/html>\s*$/i,()=>bridge+"</html>")
}
let pending=Promise.resolve()
export function BookmarkedFrame({uid,id,title,body,start}:{uid:string,id:string,title:string,body:string,start:number}){
 const ref=useRef<HTMLIFrameElement>(null)
 const [initial]=useState(start), [failed,fail]=useState(false)
 const w=useWords(),cache=useQueryClient(),last=useRef(-1),repeat=useRef<()=>void>(()=>{})
 const content=useMemo(()=>insertMarker(body,initial),[body,initial])
 useEffect(()=>{
  let active=true,revision=0
  function store(page:number){
   const rev=++revision
   last.current=page
   pending=pending.then(async()=>{
    const {supabase}=await import("@/integrations/supabase/client")
    const {data}=await supabase.auth.getSession()
    if(data.session?.user.id!==uid)return
    await callMca("mca_save_place",{_lesson:id,_page:page})
    cache.setQueryData(["mca-place",uid],{lesson_id:id,page_no:page})
    if(active&&rev===revision)fail(false)
   }).catch(()=>{if(active&&rev===revision)fail(true)})
  }
  function handle(event:MessageEvent){
   const frame=ref.current?.contentWindow
   if(!frame||event.source!==frame||event.origin!=="null"||event.data?.kind!=="mca-section-16")return
   const n=event.data.page
   if(Number.isInteger(n)&&n>=0&&n<=24&&n!==last.current)store(n)
  }
  window.addEventListener("message",handle)
  repeat.current=()=>store(last.current)
  store(initial)
  return ()=>{active=false;window.removeEventListener("message",handle)}
 },[id,uid,initial,cache])
 return <>{failed&&<p role="alert">{w[17]} <button className="underline" onClick={()=>repeat.current()}>{w[8]}</button></p>}
 <iframe ref={ref} sandbox="allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox"
 title={title} referrerPolicy="no-referrer" srcDoc={content}
 style={{display:"block",width:"100%",height:"78dvh",minHeight:"390px",border:0,borderRadius:10}}/></>
}
