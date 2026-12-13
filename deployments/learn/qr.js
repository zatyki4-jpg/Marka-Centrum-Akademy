 const verification=QRCode.create(verify,{errorCorrectionLevel:'M'}).modules
 const second=Array.from({length:verification.size+8},(_,j)=>Array.from({length:verification.size+8},(_,i)=>j>=4&&i>=4&&j<verification.size+4&&i<verification.size+4&&verification.get(j-4,i-4)?'1':'0').join(''))
 function drawQR(matrix,x,caption,url){
  const n=matrix.length,step=92/n,x0=x-46,y0=398
  pdf.setFillColor(white);pdf.roundedRect(x0,y0,92,92,3,3,'F')
  for(let j=0;j<n;j++)for(const match of matrix[j].matchAll(/1+/g))box(x0+match.index*step,y0+j*step,match[0].length*step+.025,step+.025,'#091c29')
  label(caption,x,503,9.3,'#155448','bold','center',122)
  pdf.link(x-62,396,124,111,{url})
 }
 drawQR(qrMatrix,mid-66,V[3],courseURL)
 drawQR(second,mid+66,{PL:'Sprawdź certyfikat',NL:'Controleer certificaat',EN:'Verify certificate',FR:'Vérifier le certificat'}[lang],verify)
