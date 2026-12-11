# PNG (or GIF) from the cell dumps written by scripts/shot.ts and scripts/anim.ts
#   python3 scripts/shot.py preview        -> elakyn_tui_preview.png
#   python3 scripts/shot.py --gif anim     -> elakyn_tui_anim.gif (frames from scripts/anim.json)
#   python3 scripts/shot.py hero docs.png  -> a PNG at the path you give (scripts/readme-shots.sh uses this)
import json, sys; from PIL import Image, ImageDraw, ImageFont
f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',18); fb=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',18)
cw,ch,pad=11,22,28
c2=lambda v: tuple(int(x*255) if x<=1 else int(x) for x in v)
def render(d):
  W,H=d['cols']*cw+pad*2, d['rows']*ch+pad*2+30
  win=c2(d['lines'][0][0]['bg']) if d['lines'] and d['lines'][0] else (11,11,13)
  img=Image.new('RGB',(W,H),tuple(max(0,x-5) for x in win)); g=ImageDraw.Draw(img); g.rounded_rectangle([8,8,W-8,H-8],14,fill=win)
  for i,c in enumerate([(216,67,47),(217,162,91),(134,184,146)]): g.ellipse([24+i*20,20,36+i*20,32],fill=c)
  y0=pad+22
  for r,line in enumerate(d['lines']):
    x=0
    for s in line:
      for chh in s['t']:
        if 0x2800<=ord(chh)<=0x28FF: chh='◐'
        X,Y=pad+x*cw,y0+r*ch; g.rectangle([X,Y,X+cw,Y+ch],fill=c2(s['bg'])); fg=c2(s['fg']); mx,my=X+cw//2,Y+ch//2
        if chh in '─│╭╮╰╯┌┐└┘':
          if chh in '─╮┐╯┘': g.line([X,my,mx,my],fill=fg,width=2)
          if chh in '─╭┌╰└': g.line([mx,my,X+cw,my],fill=fg,width=2)
          if chh in '│╭╮┌┐': g.line([mx,my,mx,Y+ch],fill=fg,width=2)
          if chh in '│╰╯└┘': g.line([mx,Y,mx,my],fill=fg,width=2)
        elif chh=='█': g.rectangle([X,Y+4,X+cw,Y+ch-4],fill=fg,width=2)
        elif chh in '▏▎▍▌▋▊▉': g.rectangle([X,Y+(4 if chh!='▍' or True else 0),X+round(cw*('▏▎▍▌▋▊▉'.index(chh)+1)/8),Y+ch-4],fill=fg,width=2)
        elif chh!=' ': g.text((X,Y+1),chh,font=fb if s['b'] else f,fill=fg,width=2)
        x+=1
  return img
if sys.argv[1]=='--gif':
  name=sys.argv[2]; d=json.load(open(f'scripts/{name}.json'))
  frames=[render(fr).convert('P',palette=Image.ADAPTIVE,colors=128) for fr in d['frames']]
  frames[0].save(f'elakyn_tui_{name}.gif',save_all=True,append_images=frames[1:],duration=d.get('ms',50),loop=0,optimize=True)
else:
  name=sys.argv[1]; render(json.load(open(f'scripts/shot-{name}.json'))).save(sys.argv[2] if len(sys.argv)>2 else f'elakyn_tui_{name}.png')
