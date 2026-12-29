from lib import *
# local axes: +X forward, +Y left, +Z up
DARK=lambda:mat_pbr('#1a1f2c',.95,.32); STEEL=lambda:mat_pbr('#8d99ab',1,.25); CERAM=lambda:mat_pbr('#e9eef5',0,.22,.8)
def eye(p,dirv,r,col,iris=6,lid=None):
    """glossy bionic lens eye"""
    p,dv=V(p),V(dirv).normalized()
    ball(p,r,mat_pbr('#04060a',0,.05,1)); torus(p+dv*r*.62,r*.72,r*.13,STEEL(),dv); torus(p+dv*r*.86,r*.40,r*.085,mat_glow(col,iris),dv)
    ball(p+dv*r*.80+V((0,0,r*.34)),r*.13,mat_glow('#ffffff',5))
def seeker(col='#28e0ff',pose=0.0,roll=0,happy=True):
    skin=mat_skin('#4fc3dc','#c4fbf2',freckle='#8dfff0',vs=2.0,scale=1.5,bump=.14,crease=.07); belly=mat_skin('#e2ebe4','#fff8ea',scale=2,bump=.08,crease=.05); g=mat_glow(col,7); sh=CERAM(); st=STEEL(); dk=DARK()
    b=pose
    sp=[(1.15,0,.25),(.5,0,.12),(-.5,0,0),(-1.5,b*.35,.05),(-2.5,b*.9,.3),(-3.4,b*1.2,.75),(-4.0,b*1.0,1.25)]
    tube(sp,[.5,.72,.80,.62,.40,.22,.12],skin,28,10,w=1.08,h=.92)
    tube([(p[0],p[1],p[2]-.17) for p in sp[:5]],[.40,.60,.68,.50,.28],belly,24,10,w=1.0,h=.86)
    # head
    ball((1.75,0,.55),(.92,.86,.78),skin,f=lambda c:1+.10*max(0,c.x)-.10*max(0,-c.z)); ball((2.42,0,.34),(.50,.50,.34),belly); ball((2.86,0,.47),(.13,.17,.11),dk)
    for s in(1,-1):
        eye((2.16,s*.50,.84),(.80,s*.46,.18),.43,col)
        ball((2.10,s*.50,.90),(.50,.48,.50),skin,rot=(s*.22,-.55,s*.3),keep=lambda c:c.z>.62)
        tube([(2.93,0,.27),(2.84,s*.20,.15),(2.62,s*.42,.19),(2.44,s*.56,.40)],[.03,.045,.04,.02],dk,8,6)
        ball((2.24,s*.66,.42),(.12,.06,.09),mat_glow('#ff8fb8',.8))
        # ear fins
        fin([(1.45,s*.45,1.10),(.9,s*.95,1.85),(-.1,s*1.45,2.35)],[(1.1,s*.55,.95),(.35,s*.95,1.25),(-.35,s*1.40,2.05)],mat_membrane(col,2.2,3,.35),skin,.12,ns=3)
        torus((1.32,s*.52,1.02),.20,.06,st,(-.3,s*.6,.8))
        # front wings (bionic shoulder)
        ball((.35,s*.72,.22),.34,dk); torus((.35,s*.88,.25),.30,.07,st,(0,s*1,.25)); torus((.35,s*.96,.27),.17,.05,g,(0,s*1,.25))
        up=1.25
        fin([(.55,s*.9,.3),(.75,s*2.0,.3+up*.55),(.25,s*3.1,.3+up),(-.75,s*3.9,.2+up)],[(-.35,s*.8,.15),(-.75,s*1.7,.2+up*.3),(-1.0,s*2.8,.2+up*.75),(-.85,s*3.8,.15+up)],mat_membrane(col,2.0,5,.3),st,.10,billow=.12,ns=5)
        # rear fins
        fin([(-1.9,s*.4+b*.5,.1),(-2.3,s*1.1+b*.6,.05),(-3.0,s*1.6+b*.7,.2)],[(-2.4,s*.3+b*.8,.2),(-2.8,s*.8+b*.8,.2),(-3.05,s*1.5+b*.7,.22)],mat_membrane(col,2.0,3,.3),st,.06,ns=3)
        # tail flukes
        fin([(-3.7,b*1.1,1.0),(-4.4,s*.7+b,1.6),(-5.2,s*1.0+b*.8,2.2)],[(-4.0,b*1.0,1.2),(-4.5,s*.3+b*.9,1.6),(-5.1,s*.9+b*.8,2.15)],mat_membrane(col,2.8,3,.45),st,.07,ns=3)
    # spine plates + reactor
    for i,(x,y,z,r) in enumerate([(.62,0,.12,.80),(-.10,0,.03,.88),(-.85,b*.1,.0,.80),(-1.55,b*.38,.06,.66),(-2.2,b*.72,.2,.52)]):
        ball((x,y,z),(r*.52,r*1.04,r*1.02),sh,rot=(0,-.16,-.12*b),keep=lambda c:c.z>.45,thick=.07)
        ball((x,y,z+r*1.06),(.13,.10,.06),g)
    ball((1.62,0,.62),(.80,.74,.80),sh,rot=(0,-.35,0),keep=lambda c:c.z>.70 and abs(c.y)<.55,thick=.06)
    torus((1.02,0,.26),.60,.07,dk,(1,0,.25)); torus((.92,0,.24),.64,.035,g,(1,0,.25))
    torus((-3.3,b*1.18,.70),.34,.08,st,(-1,0,.75)); torus((-3.42,b*1.18,.79),.27,.05,g,(-1,0,.75))
def centipede(spine,n,head=True,frozen=False,size=1.0,phase=0,cut_f=False,cut_b=False):
    if frozen: flesh=mat_skin('#7fb2d8','#d9f2ff',vein='#bdf3ff',vs=2.5,bump=.5); sh=mat_pbr('#bfe6ff',.1,.12,1,'#6fd0ff',.35); g=mat_glow('#c9f6ff',3); leg=mat_pbr('#a9d8f5',.3,.2,1); tip=mat_pbr('#e8fbff',.2,.1,1)
    else: flesh=mat_skin('#5b1f2c','#b4483f',vein='#ff9a2e',vs=1.6,bump=.55); sh=mat_pbr('#2b2f3d',.85,.28,.5); g=mat_glow('#ff8a1e',7); leg=mat_skin('#6b2a2c','#c0603f',bump=.4); tip=STEEL()
    P=catmull(spine,40); L=[0]
    for a,b in zip(P,P[1:]): L.append(L[-1]+(b-a).length)
    def at(d):
        d=max(0,min(L[-1],d)); i=max(1,next((k for k,x in enumerate(L) if x>=d),len(L)-1)); f=(d-L[i-1])/max(1e-6,L[i]-L[i-1]); p=P[i-1].lerp(P[i],f); return p,(P[i]-P[i-1]).normalized()
    step=L[-1]/n; s=size
    for i in range(n):
        p,t=at((i+.5)*step); yaw=math.atan2(t.y,t.x); pit=-math.asin(max(-1,min(1,t.z))); sd=V((-sin(yaw),cos(yaw),0)); f=V((cos(yaw),sin(yaw),0)); q=s*(1-.28*sm(.55,1,i/max(1,n-1)) if not cut_b else 1)
        ball(p,(step*.62,1.0*q,.72*q),flesh,(0,pit,yaw))
        ball(p+V((0,0,.05*q)),(step*.60,1.16*q,.92*q),sh,(0,pit-.13,yaw),keep=lambda c:c.z>.30,thick=.09)
        ball(p+V((0,0,.05*q)),(step*.22,.30*q,1.04*q),g,(0,pit-.13,yaw),keep=lambda c:c.z>.6,thick=.02)
        for k in(1,-1):
            ball(p+sd*k*1.04*q+V((0,0,.16*q)),(.20*q,.10*q,.13*q),g,(0,0,yaw))
            sw=sin(i*1.15+phase+(0 if k>0 else pi))*.55; a=p+sd*k*.75*q-V((0,0,.18*q)); kn=a+sd*k*1.05*q+f*sw*.5+V((0,0,.62*q)); an=a+sd*k*1.75*q+f*sw; ft=V((an.x+sd.x*k*.25,an.y+sd.y*k*.25,.02+(0 if frozen else max(0,sin(i*1.15+phase+(0 if k>0 else pi)+1.5))*.22)))
            tube([a,a.lerp(kn,.55)+V((0,0,.18)),kn],[.23*q,.19*q,.13*q],leg,12,6); ball(kn,.16*q,STEEL() if not frozen else tip); cyl(kn,an.lerp(kn,.35),.10*q,tip,.09*q); cyl(an.lerp(kn,.35),ft,.085*q,tip,.012)
        if i<n-1: pp,_=at((i+1)*step); torus(pp,.80*q,.07*q,DARK() if not frozen else tip,t)
    for flag,d in((cut_f,0),(cut_b,L[-1])):
        if flag:
            p,t=at(d); o=-1 if d==0 else 1; torus(p+t*o*.12,.72*s,.13,mat_glow('#ffd9a0' if not frozen else '#eaffff',7),t); ball(p+t*o*.02,(.3,.62*s,.55*s),mat_glow('#ff5a1e' if not frozen else '#5cc4ff',1.3),(0,0,math.atan2(t.y,t.x)))
    if head:
        p,t=at(0); t=-t; yaw=math.atan2(t.y,t.x); keep=list(CUR); CUR.clear()
        ball((.55,0,.1),(1.25*s,1.12*s,.80*s),flesh); ball((.5,0,.16),(1.35*s,1.22*s,.92*s),sh,(0,.16,0),keep=lambda c:c.z>.22 and c.x>-.75,thick=.1)
        for k in(1,-1):
            for j,(x,y,z,r) in enumerate([(1.45,.52,.42,.21),(1.22,.82,.45,.17),(1.62,.24,.36,.13)]): ball((x*s,k*y*s,z*s),r,mat_pbr('#080402',0,.05,1)); ball(((x+.09)*s,k*(y+.02)*s,(z+.02)*s),r*.78,g)
            tube([(1.35*s,k*.62*s,-.12),(2.1*s,k*.98*s,-.18),(2.75*s,k*.66*s,-.16),(2.95*s,k*.16*s,-.14)],[.26,.24,.15,.02],tip if frozen else STEEL(),12,8)
            tube([(1.4*s,k*.35*s,.62),(2.5*s,k*.95*s,1.7),(3.7*s,k*1.7*s,1.75),(4.7*s,k*2.1*s,1.15)],[.10,.07,.05,.025],leg,8,8); ball((4.7*s,k*2.1*s,1.15),.09,g)
        e=end(p+V((0,0,.08)),(0,.05,yaw)); CUR[:]=keep+[e]
def moth(col='#ffd23c',col2='#ff5ab0',flap=.75):
    bod=mat_skin('#6a5a86','#d8c7ea',bump=.3); furm=mat_pbr('#f3e6ff',0,.7,wear=False); g=mat_glow(col,7); st=STEEL()
    ball((.3,0,0),(.85,.72,.72),bod); fur((.3,0,0),(.85,.74,.74),furm,1500,.42,.022,droop=(-.5,0,0))
    tube([(-.3,0,-.05),(-1.1,0,-.2),(-2.0,0,-.5),(-2.8,0,-.95)],[.5,.56,.42,.08],bod,24,10,warp=lambda u,a:1+.06*sin(u*42))
    for k in range(5): x=-.7-k*.42; torus((x,0,-.10-.09*k-.02*k*k),.55-.06*k-.01*k*k,.045,g if k%2 else st,(1,0,.28+.05*k))
    ball((1.22,0,.12),(.50,.48,.46),bod); fur((1.1,0,.14),(.48,.48,.48),furm,450,.24,.018,keep=lambda d:d.x<.3)
    for s in(1,-1):
        eye((1.42,s*.36,.20),(.62,s*.75,.12),.30,col2,7)
        A=[(1.35,s*.14,.52),(1.9,s*.55,1.20),(2.35,s*1.15,1.55),(2.5,s*1.8,1.5)]; tube(A,[.05,.04,.03,.012],st,8,8); Q=catmull(A,7)
        for i,q in enumerate(Q[3:-1]):
            l=.42*sin(pi*(i+2)/(len(Q))) 
            for e in(1,-1): cyl(q,q+V((.25*e*l+.1,-.55*s*e*l,.9*l*e*.6)),.016,g,.006,6)
        z=flap
        fin([(.65,s*.55,.35),(1.35,s*1.7,.35+z*1.0),(1.5,s*3.0,.4+z*2.0),(.9,s*4.3,.5+z*3.0)],[(-.05,s*.55,.25),(-.6,s*1.7,.2+z*.9),(-.95,s*3.0,.2+z*1.8),(-.35,s*4.1,.4+z*2.8)],mat_membrane(col,2.0,6,.32,col2),st,.075,billow=.18,scallop=.10,ns=6)
        fin([(-.05,s*.5,.15),(-.55,s*1.6,.15+z*.5),(-1.1,s*2.6,.1+z*1.0),(-2.0,s*3.2,0+z*1.3)],[(-.55,s*.4,.05),(-1.3,s*1.0,0+z*.25),(-2.2,s*1.6,-.1+z*.55),(-2.7,s*2.5,-.1+z*.9)],mat_membrane(col2,2.0,5,.32,col),st,.06,billow=.12,scallop=.12,ns=5)
        for (c,R) in(((.35,s*2.75,.42+z*1.88),.46),((-1.35,s*1.85,.08+z*.72),.32)):
            nr=V((0,-s*z*.62,1)).normalized(); torus(V(c)+nr*.12,R,.05,mat_glow('#ffffff',4),nr); torus(V(c)+nr*.12,R*.55,.07,mat_glow(col2 if R>.4 else col,6),nr)
        torus((.35,s*.68,.3),.24,.07,st,(0,s,.5))
        for x in(.7,.3,-.1): tube([(x,s*.4,-.5),(x+.25,s*.85,-.75),(x+.35,s*.75,-1.35),(x+.6,s*.7,-1.55)],[.07,.055,.04,.015],mat_pbr('#4b4460',.4,.4),8,6)
    tube([(1.6,0,-.05),(2.05,0,-.35),(2.45,0,-.95),(2.95,0,-1.25)],[.09,.07,.06,.11],st,12,8); torus((2.98,0,-1.27),.13,.04,g,(.8,0,-.5))
def hunter(col='#ff1f2e'):
    bk=mat_pbr('#2a2f3a',.95,.30,.5); gm=mat_pbr('#6a7280',1,.3); st=STEEL(); g=mat_glow(col,8); mus=mat_skin('#2a0a10','#6a1a22',bump=.6)
    # wedge head
    hull([(4.1,.0,-.10),(3.6,.35,.05),(3.6,-.35,.05),(1.6,.95,.45),(1.6,-.95,.45),(1.3,.55,1.02),(1.3,-.55,1.02),(1.5,.8,-.15),(1.5,-.8,-.15),(3.3,.25,-.32),(3.3,-.25,-.32)],bk,.05)
    hull([(3.55,.28,-.42),(3.5,-.28,-.42),(1.5,.72,-.32),(1.5,-.72,-.32),(1.5,.6,-.85),(1.5,-.6,-.85),(3.0,.25,-.68),(3.0,-.25,-.68)],gm,.05)
    for s in(1,-1):
        hull([(3.30,s*.42,.16),(3.28,s*.35,.22),(2.05,s*.87,.50),(2.05,s*.78,.62),(3.28,s*.40,.13),(2.05,s*.92,.44)],g,0)
        hull([(1.7,s*.7,1.0),(1.5,s*.95,.6),(-.7,s*1.5,2.15),(.3,s*.75,.95),(.4,s*.95,.75)],bk,.03)
        for k in range(5): cyl((3.3-k*.32,s*(.27+k*.07),-.30-.01*k),(3.3-k*.32,s*(.27+k*.07),-.56),.055,st,.008,8)
    # muscle/cable core + segmented hull
    tube([(1.6,0,.1),(.4,0,0),(-1.4,0,.05),(-3.0,0,.15)],[.62,.66,.60,.30],mus,20,10,warp=lambda u,a:1+.10*sin(a*9))
    for i,(x,w,h,l) in enumerate([(.75,1.05,.95,1.15),(-.45,1.15,1.0,1.1),(-1.6,.92,.82,1.05),(-2.65,.62,.60,1.0)]):
        hull([(x+l*.5,y*w*.75,.35) for y in(1,-1)]+[(x+l*.5,y*w*.35,h*.88) for y in(1,-1)]+[(x-l*.55,y*w*.95,.42) for y in(1,-1)]+[(x-l*.62,y*w*.30,h*1.22) for y in(1,-1)]+[(x-.1,y*w,-.15) for y in(1,-1)],bk,.05)
        hull([(x+.12,-.07,h*1.0),(x+.12,.07,h*1.0),(x-l*.5,-.07,h*1.17),(x-l*.5,.07,h*1.17),(x-l*.55,0,h*1.55),(x-.1,0,h*1.0)],gm,.02)
        for s in(1,-1): box((x-.05,s*w*.93,.13),(l*.55,.08,.07),g,(0,0,0),0)
    for s in(1,-1):
        # blade wings
        cyl((.5,s*.7,.1),(.35,s*1.55,.35),.26,gm); torus((.35,s*1.55,.35),.27,.06,g,(0,1*s,.3))
        hull([(1.35,s*1.35,.42),(.0,s*1.25,.52),(-.4,s*1.3,.35),(.3,s*3.2,1.0),(-1.7,s*4.7,1.55),(-1.15,s*2.8,.80),(.5,s*2.0,.42)],bk,.03)
        hull([(1.38,s*1.36,.46),(1.33,s*1.36,.40),(.33,s*3.22,1.03),(-1.72,s*4.74,1.57),(.29,s*3.18,.98),(-1.66,s*4.66,1.53)],g,0)
        hull([(-1.2,s*1.0,.0),(-2.0,s*.9,.1),(-1.4,s*1.9,-.6),(-3.0,s*2.7,-1.25),(-2.1,s*1.6,-.45)],bk,.03)
        # grabber arms
        cyl((1.0,s*.72,-.35),(1.55,s*1.35,-1.05),.17,gm); ball((1.55,s*1.35,-1.05),.24,st); cyl((1.2,s*.55,-.45),(1.75,s*1.05,-.95),.06,st); cyl((1.55,s*1.35,-1.05),(2.75,s*1.15,-1.25),.14,bk); torus((2.75,s*1.15,-1.25),.20,.05,g,(1,0,0))
        for a in(0,2.1,4.2): c=V((2.8,s*1.15,-1.25)); o=V((0,cos(a),sin(a))); tube([c+o*.12,c+o*.42+V((.4,0,0)),c+o*.40+V((.8,0,0)),c+o*.08+V((1.12,0,0))],[.09,.08,.05,.005],st,8,6)
        # thrusters
        cyl((-2.2,s*.62,.25),(-3.7,s*.72,.35),.36,gm,.27); torus((-3.72,s*.72,.35),.27,.07,st,(-1,0,.06)); ball((-3.72,s*.72,.35),(.2,.23,.23),mat_glow('#ff7a4a',9)); cyl((-3.8,s*.72,.35),(-6.2,s*.78,.45),.2,mat_ghost(col,3,.15,.5),.01)
    tube([(-3.0,0,.2),(-4.2,0,.5),(-5.2,0,.3)],[.22,.16,.10],mus,12,8,warp=lambda u,a:1+.15*sin(u*50))
    hull([(-5.0,.0,.42),(-5.1,.0,.12),(-7.0,0,.55),(-5.9,.38,.32),(-5.9,-.38,.32),(-5.9,0,.6)],bk,.02)
def jelly(col='#c65cff',col2='#4ff0ff',seed=1,R=3.0,sq=1.0):
    rnd=random.Random(seed); H=2.5*sq; g=mat_glow(col2,6); g2=mat_glow(col,6)
    def bell(sc,mat,sharp=.10):
        bm=bmesh.new(); N=96; M=26; rg=[]
        for i in range(M+1):
            u=i/M; th=u*pi*.58; r=sin(th)*(1+.06*sm(.8,1,u)); z=cos(th)
            rg.append([bm.verts.new((r*R*sc*cos(a)*(1+sharp*.55*u*u*cos(a*12)),r*R*sc*sin(a)*(1+sharp*.55*u*u*cos(a*12)),z*H*sc-(.25*sm(.75,1,u)*(.5+.5*cos(a*12))))) for a in(tau*k/N for k in range(N))])
        for a,b in zip(rg,rg[1:]):
            for k in range(N): bm.faces.new((a[k],b[k],b[(k+1)%N],a[(k+1)%N]))
        me=bpy.data.meshes.new('bell'); bm.to_mesh(me); bm.free(); add(me,mat)
    bell(1,mat_ghost(col,1.7,.10,.42)); bell(.80,mat_ghost(col2,.9,.05,.35),.05)
    for k in range(12):
        a=tau*k/12; pts=[(sin(u*pi*.58)*R*1.01*cos(a)*(1+.055*u*u),sin(u*pi*.58)*R*1.01*sin(a)*(1+.055*u*u),cos(u*pi*.58)*H*1.01) for u in(.12,.3,.5,.7,.9)]; tube(pts,[.05,.07,.07,.06,.05],STEEL() if k%2 else g2,8,6)
        ball((R*1.10*cos(a),R*1.10*sin(a),-.40*sq*1.55),.13,g)
    ball((0,0,H*1.0),(.62,.62,.28),DARK()); torus((0,0,H*1.02),.60,.08,STEEL()); torus((0,0,H*1.09),.36,.06,g)
    # inner organs / core
    ball((0,0,.95*sq),(.62,.62,.72),mat_glow('#ffb8f0',3.2)); torus((0,0,.95*sq),.95,.07,STEEL(),(.2,.1,1)); torus((0,0,.95*sq),1.15,.05,g,(-.3,.2,1))
    for k in range(5): a=tau*k/5; ball((1.2*cos(a),1.2*sin(a),.55*sq),(.42,.42,.30),mat_ghost('#ff9be8',2.4,.35,.4))
    for k in range(16):
        a=tau*k/16+.1; L=rnd.uniform(3.2,5.5); ph=rnd.uniform(0,6); pts=[(R*.95*cos(a)*(1-.10*j)+.28*sin(ph+j*1.3),R*.95*sin(a)*(1-.10*j)+.28*cos(ph+j*1.1),-.4-L*j/6) for j in range(7)]; tube(pts,[.055,.05,.045,.04,.035,.025,.01],mat_ghost(col2,2.4,.5,.5) if k%2 else mat_ghost(col,2.4,.5,.5),8,6)
        for j in(2,4,6): ball(pts[j],.075,g if k%2 else g2)
    for k in range(5):
        a=tau*k/5; A=[(.35*cos(a)+.2*sin(j+k),.35*sin(a)+.2*cos(j*1.2+k),.3-j*.8) for j in range(6)]; B=[(x+.55*cos(a+.5*sin(j*2.2))*(1-j*.13),y+.55*sin(a+.5*sin(j*2.2))*(1-j*.13),z-.1) for j,(x,y,z) in enumerate(A)]
        fin(A,B,mat_membrane('#ffa8ee',1.6,4,.35,col),None)
def strider(locked=(0,),S=5.0,Hb=14.0):
    skin=mat_skin('#4d6670','#a9bdb4',vein='#35ffb0',vs=1.6,scale=.5,bump=.8); sinew=mat_skin('#7a4450','#c98278',scale=1.2,bump=.7); arm=mat_pbr('#20252f',.9,.32,.3); pl=mat_pbr('#c9d2d6',.15,.3,.5); st=STEEL(); g=mat_glow('#35ffb0',6)
    ball((0,0,Hb),(4.7,3.5,2.7),skin,f=lambda c:1+.06*sin(c.x*7)*max(0,-c.z)+.05*noise.noise(c*2.2))
    for i in range(5): x=2.6-i*1.45; r=[2.85,3.35,3.55,3.3,2.55][i]; ball((x,0,Hb+.05),(1.15,r*1.08,r*.86),pl if i%2==0 else arm,(0,-.18,0),keep=lambda c:c.z>.38,thick=.16); ball((x-.3,0,Hb+r*.90),(.42,.22,.16),g)
    tube([(3.4,0,Hb-.1),(5.0,0,Hb+.5),(6.3,0,Hb+.1)],[1.8,1.25,1.2],sinew,22,10,warp=lambda u,a:1+.05*sin(u*45)); 
    ball((7.2,0,Hb-.1),(1.9,1.45,1.25),skin); ball((7.25,0,Hb),(2.0,1.58,1.38),pl,(0,.12,0),keep=lambda c:c.z>.12 and c.x>-.8,thick=.12)
    hull([(8.9,.45,Hb-.75),(8.9,-.45,Hb-.75),(6.4,.95,Hb-.7),(6.4,-.95,Hb-.7),(6.4,.7,Hb-1.45),(6.4,-.7,Hb-1.45),(8.3,.3,Hb-1.25),(8.3,-.3,Hb-1.25)],arm,.06)
    eye((8.45,0,Hb+.05),(1,0,-.12),.72,'#35ffb0',9)
    for s in(1,-1):
        eye((8.0,s*.98,Hb+.12),(.7,s*.8,0),.32,'#35ffb0',7); tube([(6.4,s*.8,Hb+.9),(5.6,s*1.6,Hb+2.3),(4.4,s*2.2,Hb+3.1)],[.28,.18,.02],pl,12,8)
    tube([(-3.8,0,Hb),(-6.0,0,Hb-.4),(-8.0,.6,Hb-2.2),(-9.4,1.4,Hb-4.6)],[1.0,.6,.36,.05],sinew,16,10,warp=lambda u,a:1+.08*sin(u*60))
    k=0
    for sx in(1,-1):
        for sy in(1,-1):
            L=k in locked; k+=1; hip=V((sx*2.5,sy*2.2,Hb-.4)); kn=V((sx*6.6,sy*6.0,Hb+4.6)); an=V((sx*5.7,sy*5.6,3.2)); ft=V((sx*S,sy*S,.0))
            gl=mat_glow('#eafcff',9) if L else g; ic=mat_pbr('#cdeeff',.1,.12,1,'#7fd8ff',.7)
            ball(hip,1.15,arm); torus(hip+V((sx*.5,sy*.5,.35)),.95,.16,st,(sx,sy,.9)); torus(hip+V((sx*.75,sy*.75,.55)),.72,.10,gl,(sx,sy,.9))
            tube([hip,hip.lerp(kn,.45)+V((0,0,.7)),kn],[1.15,1.30,.70],ic if L else sinew,20,10,warp=lambda u,a:1+.07*sin(a*8)); m=hip.lerp(kn,.5)
            d=(kn-hip).normalized(); o=ball(m+V((0,0,.55)),(2.5,1.35,1.3),ic if L else pl,keep=lambda c:c.z>.15,thick=.12); o.rotation_mode='QUATERNION'; o.rotation_quaternion=d.to_track_quat('X','Z')
            ball(kn,1.05,arm); torus(kn,1.0,.18,st,(sx*-1,sy,0)); torus(kn+V((sx*-.35,sy*.35,0)),.5,.09,gl,(sx*-1,sy,0)); hull([kn+V((sx*.5,sy*.5,-.5)),kn+V((sx*.2,sy*.2,.9)),kn+V((sx*1.1,sy*1.1,1.9)),kn+V((sx*.9,sy*.4,.1)),kn+V((sx*.4,sy*.9,.1))],pl,.04)
            cyl(kn,kn.lerp(an,.5),.72,ic if L else pl,.58); cyl(kn.lerp(an,.42),an,.42,st); tube([kn+V((sx*-.5,sy*-.5,-.2)),kn.lerp(an,.4)+V((sx*-.75,sy*-.75,0)),an+V((sx*-.2,sy*-.2,.4))],[.26,.38,.2],ic if L else sinew,10,8)
            for q in(.12,.3): torus(kn.lerp(an,q),.76,.09,gl,(an-kn))
            ball(an,.55,arm); cyl(an,ft+V((0,0,.55)),.36,ic if L else arm,.52); cyl(ft,ft+V((0,0,.5)),1.25,ic if L else arm,.85); torus(ft+V((0,0,.28)),1.18,.13,gl)
            for a in range(4): q=a*pi/2+pi/4; hull([ft+V((cos(q+e)*r,sin(q+e)*r,z)) for e,r,z in((.35,.9,.05),(-.35,.9,.05),(0,2.0,.02),(0,1.0,.55))],pl if not L else ic,.03)
            if L: torus(ft+V((0,0,1.5)),1.0,.16,mat_glow('#ffffff',9)); torus(ft+V((0,0,2.2)),.85,.12,mat_glow('#9fe8ff',9))
def crab(col='#3fb4ff'):
    skin=mat_skin('#1d4a52','#4f9a8c',vein='#7dffcf',vs=1.4,scale=1.0,bump=.7); belly=mat_skin('#8a5a4e','#d79a78',bump=.5); pl=mat_pbr('#d8dde2',.25,.28,.5); dk=DARK(); st=STEEL(); g=mat_glow(col,7); hot=mat_glow('#ff6a2a',7)
    ball((0,0,2.0),(2.2,3.0,1.1),skin,f=lambda c:1+.07*noise.noise(c*3)+.05*abs(sin(c.y*6))*max(0,c.x)); ball((.1,0,1.7),(2.0,2.7,.95),belly)
    for y in(-1.75,0,1.75): ball((-.15,y,2.08),(2.05-.25*abs(y),1.02,1.22-.12*abs(y)),pl if y else dk,(-.13*y,-.08,0),keep=lambda c:c.z>.42 and c.x>-.82,thick=.11)
    for y in(-.88,.88): tube([(1.4,y,2.75),(.2,y,3.15),(-1.2,y,2.85)],[.05,.06,.05],g,8,8)
    for i in range(7): a=-1.05+i*.35; hull([(1.95*cos(a)+.05,2.85*sin(a)-.18,2.1),(1.95*cos(a)+.05,2.85*sin(a)+.18,2.1),(2.75*cos(a),3.6*sin(a),2.42),(1.95*cos(a),2.85*sin(a),2.4)],pl,.02)
    # weak spot at back
    torus((-2.0,0,1.95),.62,.13,st,(-1,0,.15)); ball((-1.95,0,1.95),(.22,.55,.55),hot)
    for s in(1,-1):
        torus((-1.75,s*1.25,1.9),.34,.08,st,(-1,s*.4,.15)); ball((-1.7,s*1.25,1.9),(.15,.29,.29),hot)
        tube([(1.6,s*.5,2.4),(2.0,s*.6,3.0),(2.25,s*.65,3.45)],[.16,.12,.13],skin,12,8); eye((2.3,s*.66,3.62),(1,s*.15,-.05),.30,col,8)
        for j,(x0,ang,rr) in enumerate([(.75,.35,1),(-.15,.0,1.06),(-1.0,-.42,1)]):
            h=V((x0,s*2.3,1.65)); d=V((sin(ang),s*cos(ang),0)); kn=h+d*2.0*rr+V((0,0,1.55)); an=h+d*3.3*rr+V((0,0,-.35)); ft=V((*(h+d*3.75*rr).xy,.0))
            tube([h,h.lerp(kn,.5)+V((0,0,.28)),kn],[.42,.40,.26],skin,14,8); ball(kn,.32,dk); torus(kn,.30,.06,g,(d.y,-d.x,0)); cyl(kn,an,.24,pl,.19); cyl(kn.lerp(an,.05)-d*.28,an-d*.16,.07,st); ball(an,.21,dk); cyl(an,ft,.17,st,.015)
        # claws
        a0=V((1.4,s*2.2,1.8)); a1=V((2.7,s*3.5,2.6)); a2=V((4.0,s*2.9,2.1)); tube([a0,a0.lerp(a1,.5)+V((0,0,.25)),a1],[.44,.46,.36],skin,14,8); ball(a1,.42,dk); torus(a1,.40,.07,g,(0,0,1)); tube([a1,a1.lerp(a2,.5),a2],[.32,.42,.46],skin,14,8)
        ball(a2+V((.35,0,0)),(1.05,.68,.78),skin,(0,0,-s*.25)); ball(a2+V((.35,0,.05)),(1.12,.76,.86),pl,(0,0,-s*.25),keep=lambda c:c.z>.2,thick=.09)
        tube([a2+V((1.0,s*.35,.1)),a2+V((1.9,s*.55,.2)),a2+V((2.6,s*.15,.1)),a2+V((2.9,-s*.25,.0))],[.36,.34,.2,.02],pl,12,8); tube([a2+V((1.0,-s*.3,-.1)),a2+V((1.7,-s*.55,-.1)),a2+V((2.3,-s*.5,0)),a2+V((2.7,-s*.3,0))],[.28,.24,.14,.02],st,12,8)
def hexshield(col='#3fb4ff',R=6.2,z0=.4,rows=5,span=1.15,cx=0):
    r=.62; fr=mat_glow(col,2.2); pane=mat_ghost(col,.7,.035,.18)
    dz=r*1.5; da=r*math.sqrt(3)/R
    for i in range(rows):
        n=int(span/da)
        for j in range(-n,n+1):
            a=(j+(.5 if i%2 else 0))*da; z=z0+r+i*dz
            if (abs(a)/span)**2+(((z-z0)/(rows*dz))-.35)**2*1.6>1.0: continue
            c=V((cx+R*cos(a),R*sin(a),z)); nr=V((cos(a),sin(a),0)); sd=V((-sin(a),cos(a),0)); P=[c+(sd*sin(q)+V((0,0,1))*cos(q))*r*.93 for q in(tau*k/6 for k in range(6))]
            me=bpy.data.meshes.new('hx'); me.from_pydata(P,[],[tuple(range(6))]); add(me,pane,False)
            for k in range(6): cyl(P[k],P[(k+1)%6],.02,fr,seg=6)
