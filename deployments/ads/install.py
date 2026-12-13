"""Install into a NEW copy of the active TanStack release. Refuse mismatched sources."""
from pathlib import Path
import shutil
import re
HERE = Path(__file__).resolve().parent

def once(source, old, new):
    if source.count(old)!=1:
        raise ValueError("Source mismatch: "+old[:42])
    return source.replace(old,new,1)

def install(root):
    root=Path(root)
    src=root/"src"
    base=src/"routes/__root.tsx"
    server=src/"lib/mca-checkout.server.ts"
    component=src/"components/CourseCheckout.tsx"
    for path in [base,server,component]:
        if not path.resolve().is_relative_to(root.resolve()) or path.is_symlink():
            raise ValueError("Invalid source path")
    for f in [*(src.rglob("*.tsx")),*(src.rglob("*.ts")),*(src.rglob("*.js"))]:
        if re.search(r'googletagmanager\.com|\bgtag\s*\(|\bGTM-[A-Z0-9]{5,}|CookieConsent|CookieBanner|cookiebot|onetrust',f.read_text(),re.I):
            raise ValueError("Check existing consent/tag implementation: "+f.name)
    s=server.read_text()
    if 'mca_prepare_checkout' not in s or 'mca_apply_checkout_event' not in (src/'lib/mca-webhook.server.ts').read_text() + (src/'routes/api/stripe/webhook.ts').read_text():
        raise ValueError("Expected Stripe checkout and verified fulfilment")
    s=once(s,'if (!reqOrigin || reqOrigin !== origin)', '''const www = origin === canonicalOrigin && reqOrigin === "https://www.markacentrumacademy.eu";
    if (!reqOrigin || (reqOrigin !== origin && !www))''')
    s=once(s,'const courseUrl = `${origin}/kurs/', 'const courseUrl = `${reqOrigin}/kurs/')
    s=once(s,'    const courseId = await readCourseId(request);','''    const receiptId = request.headers.get("X-MCA-Receipt");
    if (receiptId !== null) return await adsReceipt(request, receiptId);
    const courseId = await readCourseId(request);''')
    s=once(s,'return reply({ status: "open", url: session.url });',
        'return reply({ status: "open", url: session.url, ...(live ? {orderId: order.order_id} : {}) });')
    c=once(component.read_text(),'      location.assign(result.url);','      rememberOrder(result.orderId);\n      location.assign(result.url);')
    b=once(base.read_text(),'<AuthProvider>','<AuthProvider>\n          <AdsConsent />')
    if 'isPlayPurchaseSurface' not in c:
        raise ValueError("Unexpected purchase surface")
    for name in ['components/AdsConsent.tsx','lib/mca-ads.ts']:
        if (src/name).exists(): raise ValueError("Unexpected existing Ads files")
    shutil.copyfile(HERE/'AdsConsent.tsx',src/'components/AdsConsent.tsx')
    shutil.copyfile(HERE/'ads.ts',src/'lib/mca-ads.ts')
    base.write_text('import { AdsConsent } from "@/components/AdsConsent";\n'+b)
    component.write_text('import { rememberOrder } from "@/lib/mca-ads";\n'+c)
    server.write_text(s+(HERE/'receipt.ts').read_text())
