import type {Point} from '../core/series.mjs'
export function statistics(rows:Point[]):{
 summary:{mean:number,median:number,min:number,max:number},
 fit?:{slope:number,intercept:number,largest:number[],peak:number},
 predicted?:number[],residuals?:number[]
}
