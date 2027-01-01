// 幅0・絵なしの字だけを持つ、最小の TrueType。字は引数（同じ字の重なりは除く。Git Bash では \u の書き方が効かないので、全角の空白は printf で渡す）
// note の面（src/style.css の NoteHideHead・NoteHideMark）の分：node 幅0のフォントを作る.mjs "$(printf "#*~>+-.) \xe3\x80\x80\t0123456789")" 出力.ttf
import { writeFileSync } from "node:fs";
const codes=[...new Set(process.argv[2])].map(c=>c.codePointAt(0)).sort((a,b)=>a-b),n=codes.length+1;
const B=(...a)=>Buffer.concat(a);const u16=(...v)=>{const b=Buffer.alloc(v.length*2);v.forEach((x,i)=>b.writeUInt16BE(x&0xffff,i*2));return b};const u32=(...v)=>{const b=Buffer.alloc(v.length*4);v.forEach((x,i)=>b.writeUInt32BE(x>>>0,i*4));return b};
const segs=[...codes.map((c,i)=>[c,c,(i+1-c)&0xffff]),[0xffff,0xffff,1]],sc=segs.length,es=Math.floor(Math.log2(sc)),sr=2*2**es;
const sub=B(u16(...segs.map(s=>s[1])),u16(0),u16(...segs.map(s=>s[0])),u16(...segs.map(s=>s[2])),u16(...segs.map(()=>0)));
const f4=B(u16(4,14+sub.length,0,sc*2,sr,es,sc*2-sr),sub);
const name=Buffer.from("NoteHide","utf16le").swap16();
const ids=[1,2,4,6];
const t={
"OS/2":B(u16(3,0,400,5,0,0,0,0,0,0,0,0,0,0,0,0),Buffer.alloc(10),u32(0,0,0,0),Buffer.from("NONE"),u16(0x40,codes[0],codes.at(-1),800,-200,0,800,200),u32(1,0),u16(0,0,0,32,0)),
cmap:B(u16(0,1,3,1),u32(12),f4),glyf:Buffer.alloc(4),
head:B(u32(0x10000,0x10000,0,0x5F0F3CF5),u16(0,1000),Buffer.alloc(16),u16(0,0,0,0,0,8,2,0,0)),
hhea:B(u32(0x10000),u16(800,-200,0,0,0,0,0,1,0,0,0,0,0,0,0,n)),hmtx:Buffer.alloc(n*4),loca:Buffer.alloc((n+1)*2),
maxp:B(u32(0x10000),u16(n,0,0,0,0,2,0,0,0,0,0,0,0,0)),
name:B(u16(0,ids.length,6+12*ids.length),...ids.map(i=>u16(3,1,0x409,i,name.length,0)),name),
post:B(u32(0x30000,0,0,0,0,0,0,0))};
const tags=Object.keys(t).sort(),sum=b=>{let s=0;const p=B(b,Buffer.alloc((4-b.length%4)%4));for(let i=0;i<p.length;i+=4)s=(s+p.readUInt32BE(i))>>>0;return s};
const k=tags.length,e2=Math.floor(Math.log2(k));let off=12+16*k;const dir=[],data=[];
for(const g of tags){const b=t[g];dir.push(B(Buffer.from(g),u32(sum(b),off,b.length)));const p=B(b,Buffer.alloc((4-b.length%4)%4));data.push(p);off+=p.length}
const out=B(u32(0x10000),u16(k,16*2**e2,e2,16*k-16*2**e2),...dir,...data);
writeFileSync(process.argv[3],out);
writeFileSync(process.argv[3]+".js",`(async()=>{const b=Uint8Array.from(atob('${out.toString("base64")}'),c=>c.charCodeAt(0));const f=new FontFace('NoteHide',b.buffer);await f.load();document.fonts.add(f);return f.status+' ${out.length}バイト'})().catch(e=>String(e))`);
