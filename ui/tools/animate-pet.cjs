// Rebuild the in-app GHOST animation set: node ui/tools/animate-pet.cjs
// Optional art tool only (sharp 0.35.6). No runtime dependency or remote service.
// Pose landmarks follow the supplied sheet.png. A shared pixel rig keeps glasses,
// sleeves and props aligned across frames, without interpolating whole pictures.
const sharp = require('sharp')
const path = require('node:path')
const fs = require('node:fs/promises')
const out = path.resolve(__dirname, '../src/assets/ghost/pet')

const W = 128, frames = 32, tau = Math.PI * 2
const { sin, cos, round, abs, min, max } = Math
const C = {
  clear:'00000000', ink:'111032', face:'0d0c18', white:'ffffff', snow:'f9f6ff',
  lilac:'e3d6ff', shade:'cfbaff', plum:'5543a4', violet:'845be7', page:'a37bfd',
  green:'1c7559', mint:'67d6a4', light:'aef4cd', teal:'25bf90',
  blush:'ffc1a8', lip:'ff9289', pink:'ffbab1',
  brass:'dd8c12', gold:'ffb700', yellow:'ffdd3d', butter:'fff7ac',
  blue:'3166d8', hat:'312453', band:'654db4',
}
const palette = Object.fromEntries(Object.entries(C).map(([key, hex]) =>
  [key, Buffer.from(hex.length === 6 ? hex + 'ff' : hex, 'hex').readUInt32LE()]))
const { ink, face, white, snow, lilac, shade, plum, violet, page, green, mint,
  light, teal, blush, lip, pink, brass, gold, yellow, butter, blue, hat, band } = palette

// Inclusive pixel rectangles and round-ended segments, snapped to the grid.
const make = () => new Uint32Array(W*W)
let pixels
function box(x,y,w,h,color) {
  x = round(x); y = round(y)
  const left = max(0,x), right = min(W,x+round(w))
  if (right <= left) return
  for (let v=max(0,y); v<min(W,y+round(h)); v++) pixels.fill(color,v*W+left,v*W+right)
}
function oval(x,y,rx,ry,c) {
  for (let i=-ry;i<=ry;i++) {
    const span = Math.floor((rx+.25)*Math.sqrt(1 - (i/(ry+.25))**2))
    box(x-span,y+i,span*2+1,1,c)
  }
}
function line(x,y,X,Y,r,c) {
  const n = max(1,abs(X-x),abs(Y-y))
  for (let i=0;i<=n;i++) oval(x+(X-x)*i/n,y+(Y-y)*i/n,r,r,c)
}
function pathLine(pts,r,c) {
  for (let i=2;i<pts.length;i+=2) line(...pts.slice(i-2,i+2),r,c)
}
function layer(draw,edge=0,color=ink) {
  const base = pixels
  pixels = make()
  draw()
  const top = pixels
  pixels = base
  if (edge) {
    for (let y=0;y<W;y++) for (let x=0;x<W;x++) {
      const i=y*W+x
      if (top[i] && (!top[i+1] || !top[i-1] || !top[i+W] || !top[i-W]))
        oval(x,y,edge,edge,color)
    }
  }
  for (let i=0;i<top.length;i++) if (top[i]) base[i]=top[i]
}
function star(x,y,s,c) {
  if (s<1) return
  box(x-1,y-s,3,2*s+1,c); box(x-s,y-1,2*s+1,3,c)
  if (s>3) box(x-2,y-2,5,5,c)
  if (s>5) { box(x-3,y-3,7,7,c); box(x-1,y-1,3,3,white) }
}
function rays(x,y,side,r,t,c) {
  const length=round(5+2*sin(t))
  for (const angle of [.25,.79,1.33]) {
    const sx=side*sin(angle), sy=-cos(angle)
    line(x+sx*r,y+sy*r,x+sx*(r+length),y+sy*(r+length),1,c)
  }
}

function body(name,t) {
  const waving = name==='wave' || name==='fade'
  const cheer = name==='sparkle' || name==='graduate'
  const left = waving ? 22+round(4*sin(3*t)) : 23
  const hand = waving ? 66+round(3*cos(3*t)) : 69+round(6*cos(2*t))
  layer(()=>{
    if (waving || cheer) {
      line(36,80,left,hand,6,white)
      oval(left,hand,6,6,white)
    } else if (name!=='sleep' && name!=='reading') {
      const arm = name==='idle' ? 82 : 94
      line(36,87,23,arm,5,lilac)
      line(36,86,23,arm-2,5,white)
    }
    if (cheer) line(92,80,106,hand,6,white)
    else if (name==='thumbs-up') line(92,89,102,88,6,white)
    else if (name==='idea') {
      line(92,87,105,94,5,lilac); line(92,86,105,92,5,white)
    } else {
      line(92,80,100,94,7,lilac)
      line(100,94,91,104,7,lilac)
      line(92,81,99,93,6,white)
      line(99,93,90,97,5,white)
    }
    // Stepped dome, then three separately phased scallops at the hem.
    const cap=[[0,9],[3,16],[6,21],[9,24],[12,27],[16,29],[20,31],[25,33],[30,34]]
    for(let i=0;i<cap.length;i++) {
      const [y,half]=cap[i], stop=cap[i+1]?.[0]??43
      box(64-half,36+y,2*half+1,stop-y,white)
      if(i>4) box(64+half-2,36+y,3,stop-y,snow)
    }
    for (let x=30;x<=98;x++) {
      const hem = round(3.3*cos((x-64)*tau/23)+1.4*sin(t+(x-64)/9))
      const edge=max(0,abs(x-64)-30)
      const y=113+hem-edge*2
      const shadow=5+max(0,round((x-81)/2))
      box(x,76,1,y-75,lilac)
      box(x,76,1,y-75-shadow,white)
      if (x>93) box(x,80,1,max(0,y-89),white)
    }
    if (!cheer && name!=='thumbs-up' && name!=='idea') {
      box(97,85,3,10,white)
      box(98,95,4,3,white)
      box(95,98,5,4,lilac)
      box(96,96,2,3,white)
    }
  },3)
  if (waving) rays(left,hand-3,-1,10,3*t,ink)
  return {hand}
}

function tie(x,y) {
  layer(()=>{
    for (const s of [-1,1]) for(let j=3;j<=10;j++) {
      const h = j<=4 ? 2 : j<=7 ? 3 : 4
      box(x+s*j,y-h,1,2*h+1,mint)
      box(x+s*j,y+h,1,1,teal)
    }
    box(x-2,y-2,5,5,green)
    box(x-1,y-1,3,3,mint)
    box(x-9,y-3,2,2,light); box(x+7,y-3,2,2,light)
  },2,green)
}
function faceRig(name,t,n) {
  const reading=name==='reading', idea=name==='idea', sleep=name==='sleep'
  const joy=['wave','sparkle','graduate','thumbs-up','fade'].includes(name)
  const dx = reading ? 0 : name==='idle'||sleep ? -4 : -1
  const raised = reading && n>=22 && n<=27 ? 2 : 0
  const x=64+dx, y=(idea ? 64 : reading ? 66 : 62)-raised
  const eye=reading?14:idea?13:14
  tie(x, reading ? 90 : idea ? 94 : 92)
  layer(()=>{
    box(x-30,y-2,61,4,face)
    for(const side of [-1,1]) {
      const cx=x+side*eye
      oval(cx,y,13,12,face); oval(cx,y,10,9,white)
      box(cx+side*6-4,y+13,9,5,blush)
      if (joy) {
        pathLine([cx-5,y+2,cx-2,y-2,cx+2,y-2,cx+5,y+2],1,face)
      } else if (sleep) {
        pathLine([cx-5,y+1,cx-2,y+3,cx+2,y+3,cx+5,y+1],1,face)
      } else {
        const blink=reading ? 23 : idea ? 27 : 18
        const amt=abs(n-blink), h = amt===0 ? 1 : amt===1 ? 3 : 5
        const shift=reading ? round(6*((n+1)%12)/11)-3 : idea ? -side : round(1.25*sin(t))
        oval(cx+shift,y+(reading?4:idea?-2:0),3,h,face)
      }
    }
    const m=reading ? y+15 : y+14
    if (reading) oval(x,m,2,2,face)
    else if (idea) {
      const h = round(4+cos(2*t))
      oval(x,m+2,4,h,face); oval(x,m+2,2,h-2,pink)
    } else if (joy && name!=='fade') {
      layer(()=>{
        const h=round(3+sin(t*2))
        box(x-6,m-1,13,h+1,name==='thumbs-up'?white:pink)
        box(x-4,m+h,9,2,name==='thumbs-up'?white:lip)
        box(x-2,m+h+2,5,1,name==='thumbs-up'?white:lip)
      },2,face)
    } else pathLine([x-6,m,x-3,m+3,x+3,m+3,x+6,m],1,face)
  })
}

function pencil(t) {
  // Pivot at the eraser, not at the middle of the shaft.
  const axis = j => 23-round(j*(.24+.10*sin(2*t)))
  layer(()=>{
    for (let j=0;j<22;j++) {
      const x=axis(j)
      if (j<5) box(x-3,83-j,7,1,pink)
      else if (j<8) box(x-3,83-j,7,1,ink)
      else {
        box(x-3,83-j,7,1,gold)
        box(x-3,83-j,2,1,yellow)
        box(x+3,83-j,1,1,brass)
      }
    }
    for (let j=22;j<28;j++) {
      const half=round((27-j)*.6)
      box(axis(j)-half,83-j,half*2+1,1,j<26?butter:face)
    }
  },3)
  box(20,80,3,2,white)
  star(11,50,max(0,round(3.5*(sin(t)-.50)*2)),gold)
}
function book(n) {
  const tap = n>=22 && n<=27 ? 3 : 0
  layer(()=>{
    line(25,84,33,76-tap,5,white)
    box(30,71-tap,6,6,white)
  },2)
  // The page rises, crosses the spine, then settles.
  layer(()=>{
    for(const side of [-1,1]) for(let j=0;j<=21;j++) {
      const x=63+side*j, y=101-round(6*sin(j/13))
      box(x,y-3,1,22,white)
      box(x,y,1,19,violet)
      box(x,y,1,3,page)
      box(x,y+16,1,3,plum)
    }
    box(62,100,3,21,ink)
    if (n>=20 && n<=28) {
      const angle=(n-20)*Math.PI/8
      const end=round(19*cos(angle))
      for(let j=0;j<=abs(end);j++) {
        const height=round((6+7*sin(angle))*j/max(1,abs(end)))
        const x=63+Math.sign(end)*j
        box(x,98-height,1,5,shade)
        box(x,97-height,1,3,white)
      }
    }
  },2)
  layer(()=>oval(87,108,6,6,white),3)
}
function bulb(t) {
  const y=15-round(sin(t))
  layer(()=>{
    box(59,y+8,11,6,plum)
    box(60,y+9,9,2,lilac)
    box(62,y+14,5,1,ink)
    oval(64,y,10,10,gold)
    oval(64,y-1,8,8,yellow)
    box(60,y+4,9,5,gold)
    pathLine([62,y+7,61,y,64,y+2,67,y,66,y+7],1,brass)
    pathLine([60,y+1,61,y-2,66,y-2,68,y+1],1,white)
  },2)
  for(const side of [-1,1]) for(const a of [-.53,0,.53]) {
    const s = 16+cos(t*2), e=s+6+cos(t*2)
    line(64+side*s*cos(a),y+s*sin(a),64+side*e*cos(a),y+e*sin(a),1,gold)
  }
}
function thumb(t) {
  const y=round(2*sin(t*2))
  layer(()=>{
    oval(101,y+85,9,10,lilac)
    oval(101,y+83,9,9,white)
    line(104,80+y,104,69+y,4,white)
    box(91,y+80,5,2,ink)
    box(91,y+86,5,2,ink)
  },3)
  rays(104,y+68,1,11,t*2,gold)
}
function snooze(t) {
  for(let j=0;j<2;j++) {
    const k=(t/tau+j/2)%1
    const x=round(87+24*k), y=round(33-31*k)
    const w=round(6+5*k), r=k>.42?2:1
    if (k<.04 || k>.90) continue
    pathLine([x,y,x+w,y,x,y+w-1,x+w,y+w-1],r,blue)
  }
}
function confetti(t,grad) {
  for(let i=0;i<12;i++) {
    const side=i%2 ? -1 : 1
    const u=(t/tau+i*.38197)%1
    if (u<.02 || u>.98) continue
    const x=round(64+side*(grad?51+4*cos(i+t):27+25*Math.min(1,u*3)+3*sin(i+t)))
    const y=round(20+86*u)
    const color=[teal,gold,yellow,teal,page,gold][i%6]
    const s=round(1+sin(u*Math.PI)*1.7)
    if (i%3===0) star(x,y,s+round(3*cos(3*t+i)),color)
    else if (i%3===1) box(x-s,y-2,2*s,4,color)
    else oval(x,y,s,s,color)
  }
  for (const side of [-1,1]) star(64+side*40,28+side*3,round(6+2*sin(t*2+side)),gold)
}
function mortarboard(t) {
  const rise=1+round(sin(t*2))
  layer(()=>{
    box(43,26+rise,43,14,hat)
    box(46,37+rise,37,3,band)
    for (let j=-38;j<=38;j++) {
      const h=round(12*(1-abs(j)/38))
      box(64+j,21+rise-h,1,h*2+2,plum)
      box(64+j,20+rise-h,1,2,page)
      box(64+j,21+rise+h,1,2,hat)
    }
  },2)
  const x=round(98+4*sin(t*2))
  layer(()=>{
    line(64,20+rise,94,26+rise,1,yellow)
    line(94,26+rise,x,43+rise,1,gold)
    oval(64,20+rise,3,2,yellow)
    oval(x,43+rise,2,2,yellow)
    box(x-2,46+rise,6,6,gold)
    box(x,46+rise,2,6,yellow)
  },1)
}
function diploma(y) {
  const x=22
  layer(()=>{
    line(x-4,y-10,x+4,y+11,4,butter)
    line(x-5,y-10,x+3,y+11,2,white)
    line(x-4,y+3,x+4,y,2,lip)
    line(x,y+3,x-4,y+9,1,lip)
    line(x,y+3,x+1,y+10,1,lip)
    oval(x-4,y-11,4,2,brass); oval(x-4,y-11,3,1,white)
  },2)
}
function dissolve(t) {
  // The right-hand corner unravels into small square motes and reforms.
  const phase=(1-cos(t))/2
  for (let y=60;y<W;y+=5) for(let x=50;x<W;x+=5) {
    if (x+y>203-31*phase+sin(x*3+y)*6) box(x,y,5,5,0)
  }
  for(let i=0;i<13;i++) {
    const u=(i*.38197+t/tau)%1, a=i%5
    const size=round(6*(1-u))
    if(!size) continue
    box(99-7*a+22*u,101+5*a-17*u,size,size,i%2?shade:page)
  }
}
function frame(name,n) {
  pixels=make()
  const t=tau*n/frames
  const {hand}=body(name,t)
  faceRig(name,t,n)
  if(name==='idle') pencil(t)
  if(name==='thumbs-up') thumb(t)
  if(name==='reading') book(n)
  if(name==='idea') bulb(t)
  if(name==='fade') dissolve(t)
  if(name==='sparkle' || name==='graduate') confetti(t,name==='graduate')
  if(name==='graduate') { mortarboard(t); diploma(hand) }
  // Translate every layer together for buoyancy, after posing the limbs.
  const dy=round(2*sin(t))-(name==='sparkle'||name==='sleep' ? 2 : 0)
  const result=make()
  for (let i=0;i<pixels.length;i++) {
    let x=i%W,y=Math.floor(i/W)-dy
    if (name==='sleep' && y>=40) {
      const angle=.22+.04*sin(t)
      x=round((x-64)*cos(angle)-(y-78)*sin(angle)+64)
      y=round((i%W-64)*sin(angle)+(y-78)*cos(angle)+78)
    }
    if (x>=0 && x<W && y>=0 && y<W) result[i]=pixels[y*W+x]
  }
  if (name==='sleep') { pixels=result; snooze(t) }
  return Buffer.from(result.buffer)
}
const durations = {idle:110,wave:70,reading:100,idea:80,'thumbs-up':80,sparkle:70,sleep:130,fade:100,graduate:80}

// Encode complete indexed frames with their own palettes. Delta rectangles omit
// pixels when a native renderer decodes only a single frame by index.
async function gif(poses,delay,raw) {
  const blocks=[]
  for (const pose of poses) {
    const data=await sharp(pose,{raw}).gif({delay,loop:0,dither:0,colours:32}).toBuffer()
    const size=data[10]&7, end=13+3*(2<<size)
    const control=data.indexOf(Buffer.from([0x21,0xf9,4]),end)
    if (!(data[10]&128) || control<end || !(data[control+3]&1) || data[control+8]!==0x2c)
      throw new Error('Unexpected sharp GIF frame format')
    data[control+3]=9 // Restore transparent background before the next frame.
    if (!blocks.length) {
      blocks.push(data.subarray(0,-1))
    } else {
      data[control+17]=128|size
      blocks.push(data.subarray(control,control+18),data.subarray(13,end),data.subarray(control+18,-1))
    }
  }
  return Buffer.concat([...blocks,Buffer.from([0x3b])])
}

async function build() {
  await fs.mkdir(out,{recursive:true})
  for(const [name,delay] of Object.entries(durations)) {
    const poses=Array.from({length:frames},(_,i)=>frame(name,i))
    const raw={width:W,height:W,channels:4}
    const still=sharp(poses[name==='fade'?15:name==='sleep'?7:0],{raw})
    await still.png({palette:true,dither:0}).toFile(path.join(out,name+'.png'))
    if (name==='idle') {
      await still.extract({left:14,top:26,width:100,height:100}).resize(32).png()
        .toFile(path.join(out,'tray.png'))
    }
    const dest=path.join(out,name+'.gif')
    await fs.writeFile(dest,await gif(poses,delay,raw))
    const meta=await sharp(dest,{animated:true}).metadata()
    if (meta.pages!==frames || meta.pageHeight!==W || !meta.hasAlpha || meta.loop!==0 ||
        !meta.delay.every(ms=>ms===delay))
      throw new Error('Unexpected animation output: '+name)
    // A separate GIF palette on each frame must still reproduce exact RGBA.
    const decoded=await sharp(dest,{animated:true}).ensureAlpha().raw().toBuffer()
    const source=Buffer.concat(poses)
    for(let p=0;p<source.length;p+=4) {
      if (source[p+3]!==decoded[p+3] || source[p+3] && source.readUInt32LE(p)!==decoded.readUInt32LE(p))
        throw new Error('Changed sprite pixels in '+name)
    }
  }
}
build().catch(e=>{console.error(e);process.exitCode=1})
