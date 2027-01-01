(()=>{const d=document.querySelector('#nt');d.replaceWith(d.cloneNode(false));const q=document.querySelector('#nt');q.contentEditable='true';window.BL=[];window.VIS=[];window.NG=0;
 const marks=t=>[...t.matchAll(/^## |\*\*/g)].map(m=>[m.index,m.index+m[0].length]);
 const draw=(t,at)=>{q.textContent='';const p=document.createElement('p');p.style.margin='0';let i=0,open=false,into=p;
  const put=(s,m)=>{if(!s)return;const x=document.createElement('span');x.textContent=s;if(m){x.className='m';x.style.fontFamily='NoteHide, sans-serif'}into.append(x)};
  for(const [a,b] of marks(t)){put(t.slice(i,a));if(t.startsWith('**',a)){if(!open){const e=document.createElement('b');p.append(e);into=e;put('**',1);open=true}else{put('**',1);into=p;open=false}}else put(t.slice(a,b),1);i=b}
  put(t.slice(i));q.append(p);
  const w=document.createTreeWalker(p,4);let n,k=at;while((n=w.nextNode())){if(k<=n.length){getSelection().collapse(n,k);return}k-=n.length}};
 const off=(c,o)=>{const r=document.createRange();r.setStart(q,0);r.setEnd(c,o);return r.toString().length};
 q.addEventListener('beforeinput',e=>{if(e.inputType!=='deleteContentBackward'||e.isComposing)return;
  const r=e.getTargetRanges()[0];if(!r)return;const t=q.textContent,a=off(r.startContainer,r.startOffset),b=off(r.endContainer,r.endOffset),M=marks(t);
  const hit=M.find(([x,y])=>a<y&&b>x);if(!hit)return;if(!e.cancelable){NG++;return}e.preventDefault();BL.push(1);
  let i=hit[0];for(let m;(m=M.find(([x,y])=>y===i));)i=m[0];if(i>0)draw(t.slice(0,i-1)+t.slice(i),i-1)});
 q.addEventListener('compositionupdate',()=>setTimeout(()=>{const s=getSelection(),n=s.anchorNode;if(n?.length){const r=document.createRange();r.selectNodeContents(n);VIS.push(Math.round(r.getBoundingClientRect().width))}}));
 q.addEventListener('compositionend',()=>setTimeout(()=>{const s=getSelection();draw(q.textContent,off(s.anchorNode,s.anchorOffset))}));
 window.NT=(t,at)=>{VIS.length=BL.length=0;NG=0;q.focus();draw(t,at);return q.textContent};
 window.NR=()=>{const s=getSelection();return q.textContent+' ｜ カーソル '+off(s.anchorNode,s.anchorOffset)+' ｜ 止めた'+BL.length+' 止められず'+NG+' 幅'+VIS.join()};return 'ok'})()
