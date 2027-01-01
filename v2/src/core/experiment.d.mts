type Circuit={source:number,left:number,ground:number,injection:number}
export function parseEquation(raw:string):Circuit|undefined
export function measure(c:Circuit,step:number):{amps:number,volts:number}
