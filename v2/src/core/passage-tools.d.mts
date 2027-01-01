import type {AC} from './ac.mjs'
import type {Series} from './series.mjs'
export type Kind='ac'|'sheet'|'balance'
export function detect(text:string):{kind?:Kind,ac?:AC,sheet?:Series,circuit?:{source:number,left:number,ground:number,injection:number}}
export function blocks(text:string,heading?:string):{text:string,offset:number,kind?:Kind}[]
