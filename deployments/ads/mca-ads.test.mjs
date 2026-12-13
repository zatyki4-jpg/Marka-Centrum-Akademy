import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { checkout } from "../src/lib/mca-checkout.server.ts";
import { choose, rememberOrder, measure, preference } from "../src/lib/mca-ads.ts";

const id = "aaaaaaaa-eeee-4333-8111-333333333333";
const user = "ab000000-0000-4000-a000-000000000001";
const course = "11111111-1111-4111-8111-111111111111";
const origin = "https://markacentrumacademy.eu";
const proof = { session: "cs_live_example", intent: "pi_example", course };

test("Postgres restricts receipts to recent paid live orders of the correct owner", async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE mca_checkout_orders(id uuid PRIMARY KEY,user_id uuid,course_id uuid,session_id text,
      payment_intent text,status text,live boolean,paid_at timestamptz,created_at timestamptz DEFAULT now())`);
  await db.exec(await readFile(new URL("./receipt.sql", import.meta.url), "utf8"));
  const check = async (owner = user) =>
    (await db.query("SELECT public.mca_ads_receipt($1,$2) AS result", [owner, id])).rows[0].result;
  assert.equal(await check(), null);
  await db.query(
    "INSERT INTO mca_checkout_orders VALUES ($1,$2,$3,'cs_live_example','pi_example','pending',TRUE,NULL)",
    [id, user, course],
  );
  for (const role of ["anon", "authenticated"]) {
    await db.exec("SET ROLE " + role);
    await assert.rejects(check(), /permission denied/);
    await db.exec("RESET ROLE");
  }
  assert.deepEqual(await check(), { waiting: true });
  await db.exec("UPDATE mca_checkout_orders SET status='failed'");
  assert.equal(await check(), null);
  await db.exec("UPDATE mca_checkout_orders SET status='paid',paid_at=now()");
  await db.exec("SET ROLE service_role");
  assert.deepEqual(await check(), proof);
  assert.equal(await check(course), null);
  await db.exec("RESET ROLE; UPDATE mca_checkout_orders SET live=false");
  assert.equal(await check(), null);
  await db.exec("UPDATE mca_checkout_orders SET live=true,created_at=now()-interval '8 days'");
  assert.equal(await check(), null);
});

test("server requires authentication, a paid order and matching Stripe evidence", async (t) => {
  const env = {
    STRIPE_SECRET_KEY: "rk_" + "live_fixture",
    SUPABASE_URL: "https://example.invalid",
    SUPABASE_PUBLISHABLE_KEY: "fixture",
    SUPABASE_SERVICE_ROLE_KEY: "fixture",
    MCA_CHECKOUT_ORIGIN: origin,
  };
  const old = { ...process.env };
  Object.assign(process.env, env);
  t.after(() => {
    for (const k of Object.keys(env))
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
  });
  let result = null,
    changes = {},
    stripeReads = 0;
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const path = new URL(input).pathname;
    if (path === "/auth/v1/user") return Response.json({ id: user });
    if (path === "/rest/v1/rpc/mca_ads_receipt") {
      assert.deepEqual(JSON.parse(init.body), { p_order_id: id, p_user_id: user });
      return Response.json(result);
    }
    assert.equal(path, "/v1/checkout/sessions/" + proof.session);
    assert.equal(init.method, "GET");
    stripeReads++;
    return Response.json({
      id: proof.session,
      mode: "payment",
      livemode: true,
      status: "complete",
      payment_status: "paid",
      payment_intent: proof.intent,
      client_reference_id: id,
      currency: "eur",
      amount_total: 12000,
      metadata: { course_id: course, user_id: user, mca_order_id: id, integration: "mca_courses_v1" },
      ...changes,
    });
  });
  const call = (overrides = {}) =>
    checkout(
      new Request(origin + "/api/academy/checkout", {
        method: "POST",
        headers: {
          origin,
          authorization: "Bearer test",
          "content-type": "application/json",
          "x-mca-receipt": id,
          ...overrides,
        },
        body: "{}",
      }),
    );
  assert.equal((await call({ origin: "https://example.invalid" })).status, 403);
  assert.equal((await call({ origin: "https://www.markacentrumacademy.eu.fake.invalid" })).status, 403);
  assert.equal((await call({ origin: "http://www.markacentrumacademy.eu" })).status, 403);
  assert.equal((await call({ origin: "https://www.markacentrumacademy.eu" })).status, 404);
  assert.equal((await call({ authorization: "" })).status, 401);
  assert.equal((await call({ "x-mca-receipt": "bad" })).status, 400);
  assert.equal((await call()).status, 404);
  result = { waiting: true };
  assert.equal((await call()).status, 202);
  assert.equal(stripeReads, 0);
  result = proof;
  for (const bad of [
    { livemode: false },
    { status: "expired" },
    { payment_status: "unpaid" },
    { client_reference_id: user },
    { payment_intent: "pi_else" },
    { metadata: {} },
    { currency: "usd" },
    { amount_total: 0 },
  ]) {
    changes = bad;
    assert.equal((await call()).status, 409);
  }
  changes = {};
  const good = await call();
  assert.equal(good.headers.get("cache-control"), "no-store");
  assert.deepEqual(await good.json(), { transaction_id: id, value: 120, currency: "EUR" });
  changes = { amount_total: 10995 };
  assert.equal((await (await call()).json()).value, 109.95);
  process.env.STRIPE_SECRET_KEY = "rk_test_fixture";
  assert.equal((await call()).status, 400);
});

test("consent gate, no conversion for a page view, delayed payment, deduplication and withdrawal", async (t) => {
  const storage = Object.create({
    setItem(k, v) {
      this[k] = v;
    },
    getItem(k) {
      return this[k] ?? null;
    },
    removeItem(k) {
      delete this[k];
    },
  });
  const scripts = [],
    scheduled = [];
  const browser = {
    setTimeout: (fn) => scheduled.push(fn),
    clearTimeout() {},
    location: { origin, pathname: "/katalog", search: "?gclid=click-test&email=test%40example.invalid" },
  };
  const doc = {
    cookie: "",
    createElement: () => ({}),
    head: {
      appendChild(s) {
        scripts.push(s);
        s.onload();
      },
    },
  };
  for (const [key, value] of Object.entries({
    localStorage: storage,
    window: browser,
    document: doc,
    location: browser.location,
  })) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (prev) Object.defineProperty(globalThis, key, prev);
      else delete globalThis[key];
    });
  }
  let receipt = null;
  const calls = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/academy/checkout");
    assert.equal(init.headers["X-MCA-Receipt"], id);
    return receipt ? Response.json(receipt) : Response.json({ status: "pending" }, { status: 202 });
  });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const events = () => browser.dataLayer?.filter((args) => args[0] === "event") ?? [];
  assert.equal(preference(), "");
  rememberOrder(id);
  measure("token");
  await tick();
  choose("no");
  rememberOrder(id);
  measure("token");
  await tick();
  assert.equal(scripts.length, 0);
  choose("yes");
  measure("token");
  await tick();
  assert.equal(scripts.length, 1);
  assert.equal(browser.dataLayer[0][2].ad_storage, "denied");
  assert.equal(browser.dataLayer[1][2].ad_personalization, "denied");
  assert.equal(browser.dataLayer[3][2].send_page_view, false);
  assert.equal(calls.mock.callCount(), 0);
  assert.equal(events().length, 0);
  rememberOrder(id);
  measure("token");
  await tick();
  assert.equal(events().length, 0);
  receipt = { transaction_id: user, value: 120, currency: "EUR" };
  scheduled.shift()();
  await tick();
  assert.equal(events().length, 0);
  receipt.transaction_id = id;
  scheduled.shift()();
  measure("token");
  await tick();
  assert.equal(events().length, 1);
  const event = events()[0];
  assert.equal(event[1], "conversion");
  const { event_callback, ...details } = event[2];
  assert.deepEqual(details, {
    page_location: origin + "/katalog?gclid=click-test",
    page_referrer: "",
    transaction_id: id,
    value: 120,
    currency: "EUR",
    send_to: "AW-16965870813/YaNRCJ3Qm8sdEN3J-pk_",
  });
  event_callback();
  await tick();
  measure("token");
  await tick();
  assert.equal(events().length, 1);
  rememberOrder(id);
  choose("no");
  measure("token");
  await tick();
  assert.equal(events().length, 1);
  assert.equal(browser.dataLayer.at(-1)[2].ad_user_data, "denied");
  assert.equal(
    Object.keys(storage).some((k) => k.endsWith(id)),
    false,
  );
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw Error("disabled");
    },
  });
  assert.doesNotThrow(() => rememberOrder(id));
  assert.equal(preference(), "blocked");
});

test("each approved web origin keeps the session and order across Stripe", async (t) => {
  const env = {
    STRIPE_SECRET_KEY: "rk_" + "live_fixture",
    SUPABASE_URL: "https://example.invalid",
    SUPABASE_PUBLISHABLE_KEY: "fixture",
    SUPABASE_SERVICE_ROLE_KEY: "fixture",
    MCA_CHECKOUT_ORIGIN: origin,
    STRIPE_PRICE_BASIC: "price_fixture",
    STRIPE_PRICE_RENOVATION: "price_other",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
  };
  const old = { ...process.env };
  Object.assign(process.env, env);
  t.after(() => {
    for (const k of Object.keys(env))
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
  });
  let host;
  const url = "https://checkout.stripe.com/c/pay/fixture";
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const path = new URL(input).pathname;
    if (path === "/auth/v1/user") return Response.json({ id: user });
    if (path === "/rest/v1/rpc/mca_prepare_checkout")
      return Response.json({
        status: "pending",
        order_id: id,
        slug: "test-course",
        session_id: null,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      });
    if (path === "/rest/v1/rpc/mca_bind_checkout") return Response.json(null);
    assert.equal(path, "/v1/checkout/sessions");
    assert.equal(init.body.get("success_url"), host + "/kurs/test-course?mca_payment=return");
    assert.equal(init.body.get("cancel_url"), host + "/kurs/test-course");
    return Response.json({
      id: proof.session,
      mode: "payment",
      livemode: true,
      status: "open",
      url,
      client_reference_id: id,
      currency: "eur",
      amount_total: 12000,
      metadata: { course_id: course, user_id: user, mca_order_id: id, integration: "mca_courses_v1" },
    });
  });
  for (host of [origin, "https://www.markacentrumacademy.eu"]) {
    const res = await checkout(
      new Request(host + "/api/academy/checkout", {
        method: "POST",
        headers: { origin: host, authorization: "Bearer fixture", "content-type": "application/json" },
        body: JSON.stringify({ courseId: course }),
      }),
    );
    assert.deepEqual(await res.json(), { status: "open", orderId: id, url });
  }
});
