import Complex from 'complex.js'
const tau=2*Math.PI
export function solve(p,angle){
  const w=tau*p.Hz,xL=w*p.L,xC=p.C?1/(w*p.C):0
  const x=Math.abs(xL-xC)<=8*Number.EPSILON*Math.max(xL,xC)?0:xL-xC
  const z=new Complex(p.R,x)
  const i=new Complex(p.V,0).div(z)
  const phase=i.arg(),amps=i.abs(),theta=angle*Math.PI/180
  const sin=a=>Math.abs(Math.sin(a))<1e-14?0:Math.sin(a)
  return {w,xL,xC,x,impedance:z.abs(),amps,phase,phaseDeg:phase*180/Math.PI,pf:p.R/z.abs(),
    resonance:p.L&&p.C?1/(tau*Math.sqrt(p.L*p.C)):undefined,
    voltsAt:Math.SQRT2*p.V*sin(theta),ampsAt:Math.SQRT2*amps*sin(theta+phase),
    ms:angle/360*1000/p.Hz}
}
export function describe(ac){
  const {original,values,before,angle=0,parts}=ac
  function point(p,at=angle){
    const {x,amps,phaseDeg,pf,voltsAt,ampsAt,ms}=solve(p,at)
    return Object.fromEntries(Object.entries({x,amps,phaseDeg,pf,voltsAt,ampsAt,ms}).map(([k,v])=>[k,Number(v.toPrecision(9))]))
  }
  const cursorFrom=ac.sampleFrom!=null&&ac.sampleFrom!==angle?
    {angle:ac.sampleFrom,...point(values,ac.sampleFrom)}:undefined
  return {view:'ac',original,parts,angle,values,before,previous:before&&point(before),shortcut:ac.shortcut,cursorFrom,now:point(values??original)}
}
