export type Offers={budget:number,days:number,rows:[string,number,number,number][]}
export function offersFrom(prompt:string,answer:string):Offers|undefined
export function validLimits(budget?:number,days?:number):boolean
export function evaluate(o:Offers,budget:number,days:number):{rows:{name:string,price:number,extra:number,total:number,lead:number,margin:number,slack:number}[],tradeoffs?:{name:string,extraBudget:number,extraDays:number}[]}|undefined
