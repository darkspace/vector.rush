import sys,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from lib import *; from creatures import *
BLUE='#1f7dff'; YEL='#ffd21f'; GRN='#3dff5a'
def s_seeker():
    seeker(pose=.7); end((0,0,2.7),(.16,-.12,.0)); scene((9.8,-8.2,4.4),(-.85,.0,2.95),48,sz=8,focus=(2.2,-.4,3.4),fstop=5,energy=1.7)
def s_seeker_jump():
    trail([(-60,0,0),(-20,0,0)]+arc((-20,0,0),(0,0,0),5)[1:]+[(4.2,0,0)],BLUE,1.3); vehicle((8,0,0),-pi/2,0,BLUE)
    seeker(col='#5db8ff',pose=-.8); end((-9.6,-1.2,1.75),(.45,-.10,.75),1.15)
    scene((10,-27,7.6),(-.9,0,2.5),35,energy=1.4,sz=13,focus=(-7.5,-1,2),fstop=6)
def s_centipede():
    centipede([(7,-3.5,1.15),(3,-1.5,1.05),(-1.5,-2.5,1.05),(-5,1.5,1.05),(-9,4.5,1.05),(-14,3.5,1.05),(-18,6,1.05)],17,phase=.4); end()
    scene((18.5,-13.5,8.2),(.6,-.6,.4),40,sz=13,focus=(7.5,-3.6,1.4),fstop=6)
def s_centipede_cut():
    centipede([(13.0,-1.0,1.05),(9.8,-3.4,1.05),(7.0,-3.0,1.05),(4.0,-5.0,1.05)],7,cut_b=True,phase=1.5); end()
    centipede([(-2.0,-1.4,1.05),(-5.5,.4,1.05),(-8.4,-.4,1.05),(-12,1.6,1.05)],7,head=False,frozen=True,cut_f=True); end()
    trail([(0,2,0),(0,-5,0),(-15,-5,0),(-15,5,0),(-4.2,5,0)],YEL,1.3); vehicle((-.4,5,0),-pi/2,0,YEL)
    scene((13,-23,13),(-.4,-.7,.3),38,sz=17,focus=(-3,-2,1),fstop=9)
def s_moth():
    moth(flap=.85); end((-1.0,.6,4.0),(.10,.14,.22)); T=V((1.9,1.1,2.35))
    trail([(34,-6,0),(5.2,.6,0)],BLUE,1.3)
    rnd=random.Random(2)
    for i in range(90):
        t=rnd.random()**.8; p=V((5.2,.6,.9)).lerp(T,t)+V([rnd.uniform(-.6,.6)*(1-t) for _ in range(3)]); box(p,(.20*(1-.6*t),)*3,mat_glow('#5aa8ff',3.5),(rnd.random()*3,rnd.random()*3,0),0)
    CUR.clear(); moth('#ffe27a','#ff7a3c',.35); end((-22,4,8),(0,-.1,-.5),.9)
    scene((9.0,-13.5,7.2),(.7,.4,4.1),42,energy=1.3,sz=9,focus=(.2,.2,4.1),fstop=6)
def s_hunter():
    hunter(); end((0,0,3.0),(-.20,.10,0)); scene((11.4,-9.6,5.2),(-.9,.0,2.95),44,sz=10,rimA='#ff4a50',rimB='#7fc4ff',key='#dfe8ff',focus=(2.6,-.4,3.1),fstop=6,energy=1.25)
def s_hunter_chase():
    trail([(-60,0,0),(6,0,0)],GRN,1.2); vehicle((9.8,0,0),-pi/2,0,GRN)
    hunter(); end((-3.0,-4.6,2.5),(-.30,.06,.26),1); hunter(); end((-17,6.5,3.6),(.2,.05,-.16),1)
    scene((21,-19,7.5),(1.8,-.8,1.9),38,sz=15,rimA='#ff4a50',rimB='#7fc4ff',key='#dfe8ff',focus=(2,-3,2.4),fstop=7,energy=1.2)
def s_jelly():
    jelly(seed=1); end((0,0,6.8),(.12,.10,0)); jelly('#ff5ab8','#7dc8ff',seed=4,sq=.72); end((-16,24,5.2),(0,.05,0),1); jelly('#7c6cff','#6affd8',seed=6); end((-30,2,13),(.1,0,0),1.0)
    scene((14.5,-9.8,4.6),(-1.0,1.2,4.9),36,sz=11,focus=(1.5,-1,6),fstop=6)
def s_jelly_pop():
    trail([(-60,0,0),(-13,0,0)]+arc((-13,0,0),(7,0,0))[1:15],BLUE,1.3); vehicle((1.6,0,3.0),-pi/2,.12,BLUE)
    jelly('#ff5ab8','#7dc8ff',seed=4,sq=.72); end((3.6,0,4.9),(0,.15,0),1.25)
    jelly(seed=8); end((-14,17,11),(0,0,0))
    scene((14,-19,5.2),(-1.5,0,4.0),36,sz=14,focus=(2,-2,4),fstop=6)
def s_strider():
    strider(locked=(3,)); end()
    trail([(1.6,-10,0),(-10,-10,0),(-10,10,0),(10,10,0),(10,-9.9,0)],YEL,1.3); vehicle((5.5,-10,0),pi/2*-1,0,YEL)
    scene((38,-34.5,8.6),(.6,0,10.0),35,sz=30,energy=1.9,focus=(4,-6,10),fstop=9)
def s_crab():
    crab(); end((0,0,0),(0,0,-.1)); hexshield(R=5.6,rows=4,span=.95,z0=.2); end((1.7,0,0),(0,0,-.1)); scene((12.5,-13.0,8.2),(1.3,-.1,1.6),39,sz=11,focus=(2,-2,2.4),fstop=7,energy=1.3)
def s_crab_back():
    crab(); end(); hexshield(R=5.6,rows=4,span=.95,z0=.2); end((.9,0,0)); trail([(-60,0,0),(-15.5,0,0)],GRN,1.2); vehicle((-11.6,0,0),-pi/2,0,GRN)
    scene((-18,-16,8.5),(-3.6,.2,1.3),36,sz=13,rimA='#ff8a3c',focus=(-3,-1,2),fstop=8,energy=1.2)
name=sys.argv[sys.argv.index('--')+1]; final='final' in sys.argv
reset(); globals()['s_'+name](); render(os.path.join(os.path.dirname(os.path.abspath(__file__)),('final_' if final else 'pv_')+name+'.png'),final); print('OK',name)
