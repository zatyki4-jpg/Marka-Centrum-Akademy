from pathlib import Path
import shutil,re
HERE=Path(__file__).resolve().parent
def check(ok,why):
 if not ok:raise ValueError(why)
def once(s,find,new):
 check(s.count(find)==1,'Expected one source match: '+find[:40])
 return s.replace(find,new,1)
def patch(root,cid):
 check(re.fullmatch('[a-f0-9-]{36}',cid),'Course identity')
 src=root/'src'
 def file(name):
  p=src/name
  check(p.resolve()==p and p.is_file(),'Missing '+name)
  return p
 for component in ['Bookmark.tsx','SafetyTools.tsx']:
  dest=src/'components'/component
  check(dest.resolve()==dest and not dest.exists(),'Duplicate component')
  shutil.copyfile(HERE/component,dest)
 p=file('components/SafetyCourse.tsx')
 s=once(p.read_text(),'</main><SiteFooter','<CheckCertificate /></main><SiteFooter')
 p.write_text('import {CheckCertificate} from "@/components/SafetyTools"\n'+s)
 p=file('components/SafetyLesson.tsx')
 s=once(p.read_text(),'return data.body',"""const mark=await readPlace(user!.id).catch(()=>null)
      return {body:data.body,start:mark?.lesson_id===id?mark.page_no:0}""")
 s=once(s,'enabled:!!user, gcTime:0, retry:1','enabled:!!user, gcTime:0, retry:1, refetchOnWindowFocus:false')
 check(s.count('return <iframe')==1,'Frame guard')
 s=s[:s.index('return <iframe')]+'''return <BookmarkedFrame key={user.id+id+locale} uid={user.id} id={id} title={title} body={material.data.body} start={material.data.start} />
}
'''
 p.write_text('import {BookmarkedFrame} from "./Bookmark"\nimport {readPlace} from "./SafetyTools"\n'+s)
 p=file('routes/_authenticated/panel.kurs.$slug.tsx')
 s=once(p.read_text(),'{enrollment && (','''{hasAccess && course.slug==="bezpieczenstwo-na-dachu" && <>
          <ResumeSafety lessons={lessons}/>
          {isAdmin && <SafetyReport/>}
        </>}
        {enrollment && (''')
 p.write_text('import {ResumeSafety,SafetyReport} from "@/components/SafetyTools"\n'+s)
 p=file('routes/egzamin.$slug.tsx')
 s=once(p.read_text(),'{!session && !result && (','''{course.slug==="bezpieczenstwo-na-dachu" && result?.passed && <CourseReview/>}
        {!session && !result && (''')
 p.write_text('import {CourseReview} from "@/components/SafetyTools"\n'+s)
 p=file('routes/_authenticated/panel.certyfikaty.tsx')
 s=once(p.read_text(),'</CardContent>','{cert.course_id==="'+cid+'" && cert.is_valid && <CourseReview/>}</CardContent>')
 p.write_text('import {CourseReview} from "@/components/SafetyTools"\n'+s)
 p=file('lib/safetyPdf.js')
 s=p.read_text()
 check(s.count(' const Q=qrMatrix.length')==1 and s.count(' line(57,515')==1,'QR geometry')
 s=s[:s.index(' const Q=qrMatrix.length')]+(HERE/'qr.js').read_text()+s[s.index(' line(57,515'):]
 p.write_text("import QRCode from 'qrcode'\n"+s)
 print('MCA_TOOLS_PATCH_OK',flush=True)
