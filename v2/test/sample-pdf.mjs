// Minimal two-page PDF with searchable text, no external fixture.
let data='%PDF-1.4\n'
const offsets=[0]
function obj(body) {
  const id=offsets.length
  offsets.push(data.length)
  data+=id+' 0 obj\n'+body+'\nendobj\n'
}
obj('<< /Type /Catalog /Pages 2 0 R >>')
obj('<< /Type /Pages /Count 2 /Kids [4 0 R 6 0 R] >>')
obj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
for(const n of [1,2]) {
  obj('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F 3 0 R >> >> /Contents '+(n*2+3)+' 0 R >>')
  const text='BT /F 12 Tf 50 300 Td (sample'+n+') Tj ET\n2 w 50 200 m 100 200 l 110 210 l 120 190 l 130 210 l 140 190 l 150 200 l 230 200 l 230 100 l 50 100 l h S\n'
  obj('<< /Length '+text.length+' >>\nstream\n'+text+'endstream')
}
const index=data.length
data+='xref\n0 8\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+
  'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n'+index+'\n%%EOF\n'
export {data}
