import {execFile} from 'node:child_process'
import sharp from 'sharp'

export async function thumbnail(bytes){
  const small=await decode(Buffer.from(bytes)).resize(220,140,{fit:'inside',withoutEnlargement:true}).jpeg().toBuffer()
  return 'data:image/jpeg;base64,'+small.toString('base64')
}

const decode=bytes=>sharp(bytes,{limitInputPixels:32_000_000}).rotate().flatten({background:'#fff'}).toColourspace('srgb')
// Trace a narrow stroke across columns, ignoring axes and gaps. This is only
// a shape hint, never an interpretation of the quantity being plotted.
function hasTrace(data,rows,cols){
  let last=-1,length=0,low=128,high=0,gaps=0
  for(let x=0;x<128;x++){
    let first=-1,end=-1
    if(cols[x]<24)for(let y=0;y<128;y++){
      const i=3*(128*y+x)
      if(rows[y]>=64||Math.min(data[i],data[i+1],data[i+2])>=195)continue
      if(first<0)first=y
      end=y
    }
    const mid=(first+end)/2
    if(first<0||end-first>16||last>=0&&Math.abs(mid-last)>14){
      if(++gaps>3){last=-1;length=0;low=128;high=0}
      continue
    }
    last=mid;gaps=0;low=Math.min(low,mid);high=Math.max(high,mid)
    if(++length>=36&&high-low>=14)return true
  }
  return false
}
export async function describePixels(bytes){
  const source=decode(bytes),{width,height}=await source.metadata()
  const data=await source.resize(128,128,{fit:'fill'}).raw().toBuffer()
  const rows=new Uint16Array(128),cols=new Uint16Array(128)
  const ink=new Float64Array(64),colors=[0,0,0,0],rgb=[0,0,0]
  for(let i=0;i<16384;i++){
    const x=i%128,y=i>>7,r=data[i*3],g=data[i*3+1],b=data[i*3+2]
    const dark=255-Math.min(r,g,b)
    ink[(y>>4)*8+(x>>4)]+=dark
    if(dark>60){rows[y]++;cols[x]++}
    if(r>Math.max(g,b)+50)colors[0]++
    if(b>Math.max(r,g)+45)colors[1]++
    if(g>Math.max(r,b)+35)colors[2]++
    if(Math.min(r,g)>b+65)colors[3]++
    rgb[0]+=r;rgb[1]+=g;rgb[2]+=b
  }
  const lines=arr=>arr.reduce((n,x,i)=>n+Number(x>=48&&(!i||arr[i-1]<48)),0)
  const labels=['红色','蓝色','绿色','黄色'].filter((_,i)=>colors[i]>=45)
  const h=lines(rows),v=lines(cols)
  if(h>=3&&v>=3)labels.push('表格')
  else if(h&&v&&rows.some(n=>n<20)&&cols.some(n=>n<20))labels.push('交叉线')
  if(hasTrace(data,rows,cols))labels.push('曲线')
  if(width>height*1.25)labels.push('横版')
  if(height>width*1.25)labels.push('竖版')
  const signature=Buffer.from([...ink.map(n=>n/256),...rgb.map(n=>n/16384),Math.round(255*width/(width+height))])
  return {signature,labels}
}

export async function analyze(bytes){
  const features=await describePixels(bytes)
  const png=await decode(bytes).resize(1280,1280,{fit:'inside',withoutEnlargement:true}).greyscale().png().toBuffer()
  const text=await new Promise(resolve=>{
    const child=execFile('tesseract',['stdin','stdout','-l','chi_sim+eng','--psm','11'],
      {timeout:8000,windowsHide:true,maxBuffer:65536,env:{...process.env,OMP_THREAD_LIMIT:'1'}},
      (error,out)=>resolve(error?'':out.trim().slice(0,4096)))
    child.stdin?.on('error',()=>{}).end(png)
  })
  return {...features,text}
}
