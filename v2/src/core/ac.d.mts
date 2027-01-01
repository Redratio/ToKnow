export type AC={V:number,Hz:number,R:number,L:number,C:number}
export const bounds:Record<keyof AC,[number,number]>
export const acParts:Record<string,string>
export const allAC:string
export function acSource(prompt:string):AC|undefined
export function acPlan(value:unknown):boolean
export function validAC(p:unknown,source?:AC):boolean
