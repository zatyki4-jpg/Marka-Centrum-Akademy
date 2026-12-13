const safety='bb000000-0000-4000-8000-000000000059';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import { checkout } from '../src/lib/mca-checkout.server.ts';
import { mcaRpc } from '../src/lib/mca-rpc.server.ts';
import { handleMcaWebhook } from '../src/lib/mca-webhook.server.ts';
import { PGlite } from '@electric-sql/pglite';

const user='ab000000-0000-4000-a000-000000000001';
const basic='11111111-1111-4111-8111-111111111111';
const reno='f166433e-5157-4341-9a38-800c62795ebd';
const grantAt=new Date().toISOString();

async function database(t){
 const db=await PGlite.create();
 t.after(()=>db.close());
 await db.exec(`CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE TABLE auth.users(id uuid PRIMARY KEY);
 CREATE TABLE public.promo_campaigns(id uuid PRIMARY KEY,code text NOT NULL);
 CREATE TABLE public.promo_redemptions(user_id uuid,campaign_id uuid REFERENCES public.promo_campaigns(id));
 CREATE TABLE public.courses(id uuid PRIMARY KEY,slug text NOT NULL,title text NOT NULL,is_published boolean NOT NULL,price_cents int NOT NULL,currency text NOT NULL);
 CREATE TABLE public.enrollments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES auth.users(id),course_id uuid NOT NULL REFERENCES public.courses(id),
  activation_date timestamptz DEFAULT now(), expiry_date timestamptz, status text DEFAULT 'active', promo_access boolean NOT NULL DEFAULT false, UNIQUE(user_id,course_id));`);
 await db.query("INSERT INTO auth.users VALUES ($1)",[user]);
 await db.query("INSERT INTO courses VALUES ($1,'basic','Basic',true,8900,'EUR'),($2,'reno','Renovation',true,9900,'EUR')",[basic,reno]);
 await db.exec(await readFile(new URL('../supabase/migrations/20261122234000_mca_stripe_checkout.sql',import.meta.url),'utf8'));
 await db.query("INSERT INTO courses VALUES ($1,'bezpieczenstwo-na-dachu','Safety',true,5900,'EUR')",[safety]);
 return db;
}

test('PostgreSQL guards the EUR 120 course order and atomically grants lifetime access once',async t=>{
 const db=await database(t);
 const prepare=async(course=basic)=>(await db.query('select mca_prepare_checkout($1,$2,true) as sale',[user,course])).rows[0].sale;
 const first=await prepare(),other=await prepare(reno);
 assert.equal((await prepare()).order_id,first.order_id);
 assert.notEqual(other.order_id,first.order_id);
 assert.equal(first.status,'pending');
 assert.equal(first.slug,'basic');
 const event=async(state,amount=12000,course=basic,intent='pi_example',id=first.order_id,sid='cs_live_example')=>db.query(
   'select mca_apply_checkout_event($1,$2,$3,$4,true,$5,$6,$7,$8,$9)',[id,user,course,sid,state,state==='paid'?intent:null,amount,'eur',grantAt]);
 await db.exec('set role authenticated');
 await assert.rejects(prepare(),/permission denied/);
 await assert.rejects(event('paid'),/permission denied/);
 await db.exec('reset role');
 await db.exec('set role service_role');
 await event('processing');
 assert.equal((await prepare()).status,'processing');
 await assert.rejects(event('paid',8900),/payment_mismatch/);
 await assert.rejects(event('paid',12000,reno),/order_mismatch/);
 await assert.rejects(event('paid',12000,basic,'pi_bad',first.order_id,'cs_live_wrong'),/session_conflict/);
 await db.exec('reset role');
 assert.equal((await db.query('select count(*)::integer as n from enrollments')).rows[0].n,0);
 await event('paid');
 const enrollment=(await db.query('select * from enrollments')).rows[0];
 assert.equal(enrollment.course_id,basic);
 assert.equal(enrollment.user_id,user);
 assert.equal(enrollment.expiry_date,null);
 assert.equal(new Date(enrollment.activation_date).toISOString(),grantAt);
 assert.equal(enrollment.status,'active');
 assert.equal((await prepare()).status,'already_enrolled');
 await event('paid');
 await event('expired');
 await assert.rejects(event('paid',12000,basic,'pi_another'),/payment_conflict/);
 assert.equal((await db.query('select expiry_date from enrollments')).rows[0].expiry_date,null);
 await event('failed',12000,reno,null,other.order_id,'cs_live_reno');
 const replacement=await prepare(reno);
 assert.notEqual(replacement.order_id,other.order_id);
 await db.query('SELECT mca_bind_checkout($1,$2)',[replacement.order_id,'cs_live_new']);
 await db.query('SELECT mca_expire_checkout($1,$2)',[replacement.order_id,'cs_live_new']);
 const abandoned=await prepare(reno);
 assert.notEqual(abandoned.order_id,replacement.order_id);
 await db.query("UPDATE mca_checkout_orders SET expires_at=now()-interval '1 minute' WHERE id=$1",[abandoned.order_id]);
 assert.notEqual((await prepare(reno)).order_id,abandoned.order_id);
 await db.query("INSERT INTO promo_campaigns VALUES ($1,'ROOFINGBETA10')",[user]);
 await db.query("INSERT INTO promo_redemptions VALUES ($1,$1)",[user]);
 assert.equal((await prepare(reno)).status,'already_enrolled');
 await db.query('UPDATE courses SET price_cents=8900 WHERE id=$1',[reno]);
 await assert.rejects(prepare(reno),/course_unavailable/);
});

test('signed-in checkout → asynchronous payment → only the purchased course becomes available',async t=>{
  const db=await database(t);
  const origin='https://staging.example.invalid';
  const api='https://backend.example.invalid';
  const env={
    STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:'whsec_fixture',
    STRIPE_PRICE_BASIC:'price_basic',STRIPE_PRICE_RENOVATION:'price_renovation',
    MCA_CHECKOUT_ORIGIN:origin,
    SUPABASE_URL:api,SUPABASE_PUBLISHABLE_KEY:'fixture-public',SUPABASE_SERVICE_ROLE_KEY:'fixture-service',
  };
  const saved=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  t.after(()=>{for(const [key,value] of Object.entries(saved)){
    if(value===undefined) delete process.env[key]; else process.env[key]=value;
  }});
  const sqlRpc={
    mca_prepare_checkout:['p_user_id','p_course_id','p_live'],
    mca_bind_checkout:['p_order_id','p_session_id'],
    mca_apply_checkout_event:['p_order_id','p_user_id','p_course_id','p_session_id','p_live','p_state','p_payment_intent','p_amount','p_currency','p_paid_at'],
  };
  const sessions=[];
  t.mock.method(globalThis,'fetch',async (input,init)=>{
    const url=new URL(String(input));
    const headers=new Headers(init.headers);
    if(url.origin===api && url.pathname==='/auth/v1/user'){
      assert.equal(headers.get('authorization'),'Bearer signed-in-test-user');
      return Response.json({id:user});
    }
    if(url.origin===api && url.pathname.startsWith('/rest/v1/rpc/')){
      const rpc=url.pathname.split('/').at(-1);
      const fields=sqlRpc[rpc];
      assert.ok(fields);
      assert.equal(headers.get('authorization'),'Bearer fixture-service');
      const args=JSON.parse(init.body);
      assert.deepEqual(Object.keys(args).sort(),[...fields].sort());
      const {rows}=await db.query('select '+rpc+'('+fields.map((_,i)=>'$'+(i+1)).join(',')+') as result',fields.map(k=>args[k]));
      return Response.json(rows[0].result??null);
    }
    if(url.origin==='https://api.stripe.com' && url.pathname==='/v1/checkout/sessions'){
      const form=init.body;
      assert.equal(form.get('line_items[0][quantity]'),'1');
      assert.equal(form.get('line_items[0][price]'),'price_basic');
      const orderId=form.get('client_reference_id');
      assert.ok(headers.get('idempotency-key').includes(orderId));
      const session={
        id:'cs_test_abc123',object:'checkout.session',amount_total:12000,currency:'eur',mode:'payment',
        status:'open',payment_status:'unpaid',livemode:false,client_reference_id:orderId,
        metadata:Object.fromEntries(['integration','mca_order_id','user_id','course_id'].map(k=>[k,form.get('metadata['+k+']')])),
        url:'https://checkout.stripe.com/c/pay/integration-fixture',
      };
      sessions.push(session);
      return Response.json(session);
    }
    if(url.origin==='https://api.stripe.com' && url.pathname==='/v1/checkout/sessions/cs_test_abc123'){
      return Response.json(sessions[0]);
    }
    throw Error('Unexpected network request in test');
  });
  const start=async(id=basic)=> (await checkout(new Request(origin+'/api/academy/checkout',{
    method:'POST',headers:{origin,authorization:'Bearer signed-in-test-user','content-type':'application/json'},
    body:JSON.stringify({courseId:id}),
  }))).json();
  const open=await start();
  assert.equal(open.status,'open');
  assert.deepEqual(await start(),open);
  assert.equal(sessions.length,1);
  const send=async(type,paid)=>{
    const at=Math.floor(Date.now()/1000);
    const event={type,created:at,livemode:false,data:{object:{...sessions[0],status:'complete',payment_status:paid?'paid':'unpaid',payment_intent:paid?'pi_abc123':null}}};
    const bytes=JSON.stringify(event);
    const hmac=createHmac('sha256',env.STRIPE_WEBHOOK_SECRET).update(at+'.'+bytes).digest('hex');
    const req=new Request(origin+'/api/stripe/webhook',{method:'POST',headers:{'stripe-signature':`t=${at},v1=${hmac}`},body:bytes});
    return handleMcaWebhook(req,{secret:env.STRIPE_WEBHOOK_SECRET,stripeKey:env.STRIPE_SECRET_KEY,
      applyPayment:async data=>mcaRpc('mca_apply_checkout_event',data)});
  };
  assert.equal((await send('checkout.session.completed',false)).status,200);
  assert.deepEqual(await start(),{status:'processing'});
  assert.deepEqual((await db.query('select user_id,course_id from enrollments')).rows,[]);
  assert.equal((await send('checkout.session.async_payment_succeeded',true)).status,200);
  assert.equal((await send('checkout.session.async_payment_succeeded',true)).status,200);
  assert.deepEqual((await db.query('select user_id,course_id,status,expiry_date from enrollments')).rows,
    [{user_id:user,course_id:basic,status:'active',expiry_date:null}]);
  assert.deepEqual(await start(),{status:'already_enrolled'});
});
test('59 inclusive Checkout → asynchronous payment → only the purchased course becomes available',async t=>{
  const db=await database(t);
  const origin='https://staging.example.invalid';
  const api='https://backend.example.invalid';
  const env={
    STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:'whsec_fixture',
    STRIPE_PRICE_BASIC:'price_basic',STRIPE_PRICE_RENOVATION:'price_renovation',
    MCA_CHECKOUT_ORIGIN:origin,
    SUPABASE_URL:api,SUPABASE_PUBLISHABLE_KEY:'fixture-public',SUPABASE_SERVICE_ROLE_KEY:'fixture-service',
  };
  const saved=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  t.after(()=>{for(const [key,value] of Object.entries(saved)){
    if(value===undefined) delete process.env[key]; else process.env[key]=value;
  }});
  const sqlRpc={
    mca_prepare_checkout:['p_user_id','p_course_id','p_live'],
    mca_bind_checkout:['p_order_id','p_session_id'],
    mca_apply_checkout_event:['p_order_id','p_user_id','p_course_id','p_session_id','p_live','p_state','p_payment_intent','p_amount','p_currency','p_paid_at'],
  };
  const sessions=[];
  t.mock.method(globalThis,'fetch',async (input,init)=>{
    const url=new URL(String(input));
    const headers=new Headers(init.headers);
    if(url.origin===api && url.pathname==='/auth/v1/user'){
      assert.equal(headers.get('authorization'),'Bearer signed-in-test-user');
      return Response.json({id:user});
    }
    if(url.origin===api && url.pathname.startsWith('/rest/v1/rpc/')){
      const rpc=url.pathname.split('/').at(-1);
      const fields=sqlRpc[rpc];
      assert.ok(fields);
      assert.equal(headers.get('authorization'),'Bearer fixture-service');
      const args=JSON.parse(init.body);
      assert.deepEqual(Object.keys(args).sort(),[...fields].sort());
      const {rows}=await db.query('select '+rpc+'('+fields.map((_,i)=>'$'+(i+1)).join(',')+') as result',fields.map(k=>args[k]));
      return Response.json(rows[0].result??null);
    }
    if(url.origin==='https://api.stripe.com' && url.pathname==='/v1/checkout/sessions'){
      const form=init.body;
      assert.equal(form.get('line_items[0][quantity]'),'1');
      assert.equal(form.get('line_items[0][price_data][product]'),'prod_mcaSafety');
      assert.equal(form.get('line_items[0][price_data][unit_amount]'),'5900');
      assert.equal(form.get('line_items[0][price_data][tax_behavior]'),'inclusive');
      assert.equal(form.get('line_items[0][price_data][currency]'),'eur');
      assert.equal(form.get('cancel_url'),origin+'/kurs/bezpieczenstwo-na-dachu');
      assert.equal(form.get('success_url'),origin+'/kurs/bezpieczenstwo-na-dachu?mca_payment=return');
      const orderId=form.get('client_reference_id');
      assert.ok(headers.get('idempotency-key').includes(orderId));
      const session={
        id:'cs_test_abc123',object:'checkout.session',amount_total:5900,currency:'eur',mode:'payment',
        status:'open',payment_status:'unpaid',livemode:false,client_reference_id:orderId,
        metadata:Object.fromEntries(['integration','mca_order_id','user_id','course_id'].map(k=>[k,form.get('metadata['+k+']')])),
        url:'https://checkout.stripe.com/c/pay/integration-fixture',
      };
      sessions.push(session);
      return Response.json(session);
    }
    if(url.origin==='https://api.stripe.com' && url.pathname==='/v1/checkout/sessions/cs_test_abc123'){
      return Response.json(sessions[0]);
    }
    throw Error('Unexpected network request in test');
  });
  const start=async(id=safety)=> (await checkout(new Request(origin+'/api/academy/checkout',{
    method:'POST',headers:{origin,authorization:'Bearer signed-in-test-user','content-type':'application/json'},
    body:JSON.stringify({courseId:id,price:1,amount_total:10,user_id:basic}),
  }))).json();
  const open=await start();
  assert.equal(open.status,'open');
  assert.deepEqual(await start(),open);
  assert.equal(sessions.length,1);
  const send=async(type,paid)=>{
    const at=Math.floor(Date.now()/1000);
    const event={type,created:at,livemode:false,data:{object:{...sessions[0],status:'complete',payment_status:paid?'paid':'unpaid',payment_intent:paid?'pi_abc123':null}}};
    const bytes=JSON.stringify(event);
    const hmac=createHmac('sha256',env.STRIPE_WEBHOOK_SECRET).update(at+'.'+bytes).digest('hex');
    const req=new Request(origin+'/api/stripe/webhook',{method:'POST',headers:{'stripe-signature':`t=${at},v1=${hmac}`},body:bytes});
    return handleMcaWebhook(req,{secret:env.STRIPE_WEBHOOK_SECRET,stripeKey:env.STRIPE_SECRET_KEY,
      applyPayment:async data=>mcaRpc('mca_apply_checkout_event',data)});
  };
  assert.equal((await send('checkout.session.completed',false)).status,200);
  assert.deepEqual(await start(),{status:'processing'});
  assert.deepEqual((await db.query('select user_id,course_id from enrollments')).rows,[]);
  assert.equal((await send('checkout.session.async_payment_succeeded',true)).status,200);
  assert.equal((await send('checkout.session.async_payment_succeeded',true)).status,200);
  assert.deepEqual((await db.query('select user_id,course_id,status,expiry_date from enrollments')).rows,
    [{user_id:user,course_id:safety,status:'active',expiry_date:null}]);
  assert.deepEqual(await start(),{status:'already_enrolled'});
});
test('59 restore by authenticated status check → asynchronous payment → only the purchased course becomes available',async t=>{
  const db=await database(t);
  const origin='https://staging.example.invalid';
  const api='https://backend.example.invalid';
  const env={
    STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:'whsec_fixture',
    STRIPE_PRICE_BASIC:'price_basic',STRIPE_PRICE_RENOVATION:'price_renovation',
    MCA_CHECKOUT_ORIGIN:origin,
    SUPABASE_URL:api,SUPABASE_PUBLISHABLE_KEY:'fixture-public',SUPABASE_SERVICE_ROLE_KEY:'fixture-service',
  };
  const saved=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  t.after(()=>{for(const [key,value] of Object.entries(saved)){
    if(value===undefined) delete process.env[key]; else process.env[key]=value;
  }});
  const sqlRpc={mca_safety_pending:['p_user_id','p_live'],
    mca_prepare_checkout:['p_user_id','p_course_id','p_live'],
    mca_bind_checkout:['p_order_id','p_session_id'],
    mca_apply_checkout_event:['p_order_id','p_user_id','p_course_id','p_session_id','p_live','p_state','p_payment_intent','p_amount','p_currency','p_paid_at'],
  };
  const sessions=[];
  t.mock.method(globalThis,'fetch',async (input,init)=>{
    const url=new URL(String(input));
    const headers=new Headers(init.headers);
    if(url.origin===api && url.pathname==='/auth/v1/user'){
      assert.equal(headers.get('authorization'),'Bearer signed-in-test-user');
      return Response.json({id:user});
    }
    if(url.origin===api && url.pathname.startsWith('/rest/v1/rpc/')){
      const rpc=url.pathname.split('/').at(-1);
      const fields=sqlRpc[rpc];
      assert.ok(fields);
      assert.equal(headers.get('authorization'),'Bearer fixture-service');
      const args=JSON.parse(init.body);
      assert.deepEqual(Object.keys(args).sort(),[...fields].sort());
      const {rows}=await db.query('select '+rpc+'('+fields.map((_,i)=>'$'+(i+1)).join(',')+') as result',fields.map(k=>args[k]));
      return Response.json(rows[0].result??null);
    }
    if(url.origin==='https://api.stripe.com' && url.pathname==='/v1/checkout/sessions'){
      const form=init.body;
      assert.equal(form.get('line_items[0][quantity]'),'1');
      assert.equal(form.get('line_items[0][price_data][product]'),'prod_mcaSafety');
      assert.equal(form.get('line_items[0][price_data][unit_amount]'),'5900');
      assert.equal(form.get('line_items[0][price_data][tax_behavior]'),'inclusive');
      assert.equal(form.get('line_items[0][price_data][currency]'),'eur');
      assert.equal(form.get('cancel_url'),origin+'/kurs/bezpieczenstwo-na-dachu');
      assert.equal(form.get('success_url'),origin+'/kurs/bezpieczenstwo-na-dachu?mca_payment=return');
      const orderId=form.get('client_reference_id');
      assert.ok(headers.get('idempotency-key').includes(orderId));
      const session={
        id:'cs_test_abc123',object:'checkout.session',amount_total:5900,currency:'eur',mode:'payment',
        status:'open',payment_status:'unpaid',livemode:false,client_reference_id:orderId,
        metadata:Object.fromEntries(['integration','mca_order_id','user_id','course_id'].map(k=>[k,form.get('metadata['+k+']')])),
        url:'https://checkout.stripe.com/c/pay/integration-fixture',
      };
      sessions.push(session);
      return Response.json(session);
    }
    if(url.origin==='https://api.stripe.com' && url.pathname==='/v1/checkout/sessions/cs_test_abc123'){
      return Response.json(sessions[0]);
    }
    throw Error('Unexpected network request in test');
  });
  const start=async(id=safety)=> (await checkout(new Request(origin+'/api/academy/checkout',{
    method:'POST',headers:{origin,authorization:'Bearer signed-in-test-user','content-type':'application/json'},
    body:JSON.stringify({courseId:id,price:1,amount_total:10,user_id:basic}),
  }))).json();
  const open=await start();
  assert.equal(open.status,'open');
  assert.deepEqual(await start(),open);
  assert.equal(sessions.length,1);
  const send=async(type,paid)=>{
    const at=Math.floor(Date.now()/1000);
    const event={type,created:at,livemode:false,data:{object:{...sessions[0],status:'complete',payment_status:paid?'paid':'unpaid',payment_intent:paid?'pi_abc123':null}}};
    const bytes=JSON.stringify(event);
    const hmac=createHmac('sha256',env.STRIPE_WEBHOOK_SECRET).update(at+'.'+bytes).digest('hex');
    const req=new Request(origin+'/api/stripe/webhook',{method:'POST',headers:{'stripe-signature':`t=${at},v1=${hmac}`},body:bytes});
    return handleMcaWebhook(req,{secret:env.STRIPE_WEBHOOK_SECRET,stripeKey:env.STRIPE_SECRET_KEY,
      applyPayment:async data=>mcaRpc('mca_apply_checkout_event',data)});
  };
  assert.equal((await send('checkout.session.completed',false)).status,200);
  assert.deepEqual(await start(),{status:'processing'});
  assert.deepEqual((await db.query('select user_id,course_id from enrollments')).rows,[]);

  const status=async()=>await (await checkout(new Request(origin+'/api/academy/checkout',{
  method:'POST',headers:{origin,authorization:'Bearer signed-in-test-user','content-type':'application/json','X-MCA-Safety-Status':'1'},body:JSON.stringify({courseId:safety})}))).json()
  Object.assign(sessions[0],{status:"complete",payment_status:"paid",payment_intent:"pi_abc123"})
  assert.equal((await status()).status,"already_enrolled")
  assert.equal((await send('checkout.session.async_payment_succeeded',true)).status,200)
  assert.equal((await status()).status,"unavailable")
  assert.equal(sessions.length,1)
  assert.deepEqual((await db.query('select user_id,course_id,status,expiry_date from enrollments')).rows,
    [{user_id:user,course_id:safety,status:'active',expiry_date:null}])
})

test('59 EUR decline, expiration, future retry, cross-course and duplicate guards',async t=>{
 const db=await database(t)
 const prepare=async c=>(await db.query('select mca_prepare_checkout($1,$2,true) as sale',[user,c])).rows[0].sale
 await db.query("INSERT INTO promo_campaigns VALUES ($1,'ROOFINGBETA10')",[user])
 await db.query("INSERT INTO promo_redemptions VALUES ($1,$1)",[user])
 assert.equal((await prepare(basic)).status,'already_enrolled')
 const first=await prepare(safety)
 assert.equal(first.status,'pending')
 const event=(id,sid,state,cents=5900,code='eur')=>db.query('select mca_apply_checkout_event($1,$2,$3,$4,true,$5,$6,$7,$8,$9)',[id,user,safety,sid,state,'pi_fixture',cents,code,grantAt])
 await assert.rejects(event(first.order_id,'cs_live_1','paid',12000),/payment_mismatch/)
 await assert.rejects(event(first.order_id,'cs_live_1','paid',5900,'usd'),/payment_mismatch/)
 await event(first.order_id,'cs_live_1','expired')
 const second=await prepare(safety)
 await event(second.order_id,'cs_live_2','failed')
 const third=await prepare(safety)
 assert.notEqual(third.order_id,second.order_id)
 assert.equal((await db.query("SELECT * FROM enrollments")).rows.length,0)
 await event(third.order_id,'cs_live_3','paid')
 await event(third.order_id,'cs_live_3','paid')
 assert.equal((await db.query("SELECT * FROM enrollments")).rows.length,1)
})
