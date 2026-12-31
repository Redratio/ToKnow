import {memo} from 'react'

// All paths are static. No animation loop, canvas or GPU filters.
export const Sky=memo(function Sky(){
  return <svg className="sky" aria-hidden="true" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="tide" x1="0" y1="1" x2="1" y2="0">
        <stop stopColor="#0a2446" stopOpacity="0"/><stop offset=".65" stopColor="#175cca" stopOpacity=".35"/><stop offset="1" stopColor="#288af8" stopOpacity=".45"/>
      </linearGradient>
      <linearGradient id="fade"><stop stopColor="#619eff" stopOpacity="0"/><stop offset=".7" stopColor="#6bb9ff"/><stop offset="1" stopColor="#3a96ee" stopOpacity=".05"/></linearGradient>
      <linearGradient id="wing" x2=".85" y2="1"><stop stopColor="#a4e7ff"/><stop offset=".49" stopColor="#599eee"/><stop offset="1" stopColor="#2451bd"/></linearGradient>
      <linearGradient id="tail" x2="1" y2=".4"><stop stopColor="#3066c9"/><stop offset="1" stopColor="#82d6ff"/></linearGradient>
      <pattern id="points" width="23" height="23" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".9" fill="#82d6ff"/></pattern>
    </defs>
    <g className="waves">
      <path fill="url(#tide)" d="M0 699 Q275 640 620 658 C1100 685 1190 482 1490 381V960H0Z"/>
      <path fill="url(#tide)" opacity=".48" d="M330 920 C730 632 1160 734 1470 422V930Z"/>
      <path fill="#05132d" opacity=".45" d="M0 714 C590 533 1061 893 1450 527V910H0Z"/>
      <g stroke="url(#fade)" fill="none" strokeWidth=".9">
        {Array.from({length:28},(_,i)=><path key={i} opacity={.34-i*.008} d={`M-50 ${663+i*8} C470 ${544+i*10} 1050 ${957-i*6} 1530 ${324+i*14}`}/>)}
      </g>
    </g>
    <g className="paper">
      <path fill="url(#points)" opacity=".17" d="M958 197h238v184H958zM1211 197h118v92h-118z"/>
      <path d="M691 545 C895 538 935 420 876 425 C804 431 850 542 982 404" stroke="#84d7ff" strokeWidth="1.3" strokeDasharray="5 8" fill="none" opacity=".66"/>
      <g transform="translate(969 267) rotate(-8 115 84)">
        <path d="M-49 65 243 -27 53 100Z" fill="url(#tail)"/>
        <path d="M53 100 243 -27 87 176Z" fill="#163989"/>
        <path d="M87 176 93 113 243 -27Z" fill="#4987de"/>
        <path d="M87 176 147 127 93 113Z" fill="#376bc2"/>
        <path d="M93 113 243 -27 208 178Z" fill="url(#wing)"/>
        <path d="M-49 65 243 -27 208 178 93 113 243 -27 53 100Z" stroke="#c8efff" opacity=".6" fill="none"/>
        <path d="M93 113 87 176 53 100" stroke="#96ddff" opacity=".5" fill="none"/>
        <path d="M-114 95 -42 71M-58 147 28 108M-22 141 31 116M126 198 182 171" stroke="#6cbdff" opacity=".58"/>
      </g>
      {[[863,296],[1283,409],[1057,514],[1169,159],[789,433]].map(([x,y],i)=>
        <path key={i} transform={`translate(${x} ${y}) scale(${i===0?1:.62})`} d="M0-10 1.4-1.4 8 0 1.4 1.4 0 10 -1.4 1.4 -8 0 -1.4-1.4Z" fill="#b3ecff"/>)}
    </g>
  </svg>
})
