import math
from pathlib import Path
# grade: altura 120, traço 20
sx,sy=-0.2,-0.98; n=math.hypot(sx,sy); sx/=n; sy/=n
cxl,yb,rb=33,100,10
px,py=cxl+rb*sy, yb-rb*sx       # ponto de tangência do vale com a haste
t=(py+14)/-sy; ax,ay=px+sx*t, py+sy*t
cy=80; R=80-(cxl+rb)
def inner(y): # borda interna da haste + respiro
    return px+sx*((py-y)/-sy)+10/abs(sy)+7
def arc(r,a=80):
    s=math.sin(math.radians(a))*r; c=math.cos(math.radians(a))*r
    return f"M{80-s:.2f} {cy-c:.2f}A{r} {r} 0 0 1 {80+s:.2f} {cy-c:.2f}"
def W(c,i=''):
    return (f'<defs><clipPath id="wt{i}"><path d="M-20 0H180V140H-20Z"/></clipPath><clipPath id="wi{i}"><path d="M{inner(-6):.2f} -6H{160-inner(-6):.2f}L{160-inner(74):.2f} 74H{inner(74):.2f}Z"/></clipPath></defs>'
     f'<path clip-path="url(#wt{i})" d="M{ax:.2f} {ay:.2f}L{px:.2f} {py:.2f}A{rb} {rb} 0 0 0 {cxl+rb} {yb}V{cy}A{R} {R} 0 0 1 {80+R} {cy}V{yb}A{rb} {rb} 0 0 0 {160-px:.2f} {py:.2f}L{160-ax:.2f} {ay:.2f}" fill="none" stroke="{c}" stroke-width="20"/>'
     f'<g clip-path="url(#wi{i})"><path d="{arc(59)}{arc(75.5)}" fill="none" stroke="{c}" stroke-width="10"/></g>'
     f'<circle cx="80" cy="103" r="12" fill="{c}"/>')
T=lambda c:f'<path d="M0 0H80V20H50V120H30V20H0Z" fill="{c}"/>'
B=lambda c:f'<path fill-rule="evenodd" d="M0 0H48A33 33 0 0 1 68.4 58.95A33 33 0 0 1 51 120H0ZM20 20V49H46a14.5 14.5 0 0 0 0-29ZM20 68V100H49a16 16 0 0 0 0-32Z" fill="{c}"/>'
LE=px+sx*(py/-sy)-10/abs(sy)   # borda esquerda do W no topo
WX=80+10-LE; BX=WX+160-LE+10
def word(c,i=''): return f'{T(c)}<g transform="translate({WX:.2f} 0)">{W(c,i)}</g><g transform="translate({BX:.2f} 0)">{B(c)}</g>'
WW,H=round(BX+84,1),120
if __name__=='__main__':
    svg=lambda vb,b:f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}">{b}</svg>\n'
    p=Path(__file__).parent
    (p/'twb-branco.svg').write_text(svg(f'0 0 {WW} {H}',word('#fff')))
    (p/'twb-preto.svg').write_text(svg(f'0 0 {WW} {H}',word('#000')))
    icon=f'<rect width="512" height="512" fill="#000"/><g transform="translate(102 141) scale(1.92)">{W("#fff")}</g>'
    (p/'icone.svg').write_text(svg('0 0 512 512',icon))
