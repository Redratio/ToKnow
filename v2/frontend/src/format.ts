import MarkdownIt from 'markdown-it'
import pure from 'dompurify'

const markdown=new MarkdownIt({html:false,breaks:true,linkify:false,maxNesting:20})
markdown.disable(['autolink'])
markdown.renderer.rules.image=(tokens,i)=>{
  const token=tokens[i],url=String(token.attrGet('src')??'')
  const name=markdown.utils.escapeHtml(token.content||'外部图片')
  return markdown.validateLink(url)?'<a href="'+markdown.utils.escapeHtml(url)+'" target="_blank" rel="noreferrer noopener">'+name+' ↗</a>':name
}
markdown.validateLink=url=>/^https?:\/\/[^\s]+$/i.test(url)
markdown.renderer.rules.link_open=(tokens,i,options,_,self)=>{
  tokens[i].attrSet('target','_blank')
  tokens[i].attrSet('rel','noreferrer noopener')
  return self.renderToken(tokens,i,options)
}
const delimiters=[['$$','$$'],['\\[','\\]'],['\\(','\\)'],['$','$']]
markdown.inline.ruler.before('escape','formula',(s,silent)=>{
  const start=s.pos
  for(const [open,close] of delimiters){
    if(!s.src.startsWith(open,start))continue
    const a=start+open.length
    const b=s.src.indexOf(close,a)
    if(b<=a||b-a>4000||b+close.length>s.posMax)return false
    const body=s.src.slice(a,b)
    if(open==='$'&&(/^\s|\s$|\n/.test(body)||/\d/.test(s.src[b+1]??'')))return false
    if(!silent){
      const token=s.push('formula','math',0)
      token.content=body.trim()
      token.markup=open
    }
    s.pos=b+close.length
    return true
  }
  return false
})
type Engine=typeof import('katex').default
markdown.renderer.rules.formula=(tokens,i,_,context)=>{
  const env=context as {math?:Engine,left:number}
  const {content,markup}=tokens[i]
  if(env.math&&env.left-- > 0)try{
    return env.math.renderToString(content,{displayMode:markup==='$$'||markup==='\\[',output:'mathml',
      trust:false,strict:'error',throwOnError:true,maxExpand:400,maxSize:12})
  }catch{ /* A malformed expression should not break the message. */ }
  return '<code>'+markdown.utils.escapeHtml(content)+'</code>'
}

export async function format(text:string){
  const math=/\$|\\[[(]/.test(text)?(await import('katex')).default:undefined
  const html=markdown.render(text,{math,left:100})
  return pure.sanitize(html,{USE_PROFILES:{html:true,mathMl:true},ADD_ATTR:['target','display'],
    FORBID_TAGS:['style','img','input','form','button','audio','video','iframe','object'],
    FORBID_ATTR:['style','id','name','src','srcset'],ALLOW_DATA_ATTR:false})
}
