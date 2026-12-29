import bpy, bmesh, math, random
from mathutils import Vector as V, Matrix, Euler, Quaternion, noise
import os
MESH=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','..','assets','meshes','')
pi=math.pi; tau=2*pi
sin,cos=math.sin,math.cos
def lerp(a,b,t): return a+(b-a)*t
def sm(a,b,x):
    t=max(0,min(1,(x-a)/(b-a))); return t*t*(3-2*t)
def hexc(h):
    h=h.lstrip('#'); c=[int(h[i:i+2],16)/255 for i in (0,2,4)]
    return tuple((x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4) for x in c)
CUR=[]          # objects created since last begin()
MATS={}
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True); MATS.clear(); CUR.clear(); random.seed(7)
def begin(): CUR.clear()
def end(loc=(0,0,0),rot=(0,0,0),scale=1):
    e=bpy.data.objects.new('grp',None); bpy.context.collection.objects.link(e)
    for o in CUR:
        if o.parent is None: o.parent=e
    CUR.clear()
    e.location=loc; e.rotation_euler=rot; e.scale=(scale,)*3
    return e
def add(me,mat,smooth=True,name='o'):
    o=bpy.data.objects.new(name,me); bpy.context.collection.objects.link(o)
    if mat: me.materials.append(mat)
    if smooth:
        for p in me.polygons: p.use_smooth=True
    CUR.append(o); return o
# ---------------- materials
def newmat(key):
    if key in MATS: return MATS[key],True
    m=bpy.data.materials.new(str(key)[:50]); m.use_nodes=True; MATS[key]=m; return m,False
def nn(nt,t,**k):
    n=nt.nodes.new(t)
    for a,b in k.items(): setattr(n,a,b)
    return n
def ramp(nt,src,stops):
    r=nn(nt,'ShaderNodeValToRGB'); cr=r.color_ramp
    while len(cr.elements)<len(stops): cr.elements.new(.5)
    for e,(p,c) in zip(cr.elements,stops): e.position=p; e.color=(*c,1) if len(c)==3 else c
    nt.links.new(src,r.inputs[0]); return r.outputs[0]
def mat_glow(col,s=6):
    m,h=newmat(('glow',col,s))
    if h: return m
    nt=m.node_tree; nt.nodes.clear(); e=nn(nt,'ShaderNodeEmission'); e.inputs[0].default_value=(*hexc(col),1); e.inputs[1].default_value=s
    nt.links.new(e.outputs[0],nn(nt,'ShaderNodeOutputMaterial').inputs[0]); return m
def mat_skin(c1,c2,vein=None,vs=2.0,scale=2.2,bump=.35,rough=.38,sss=.12,freckle=None,crease=.45):
    m,h=newmat(('skin',c1,c2,vein,vs,scale,bump,rough,freckle,crease))
    if h: return m
    nt=m.node_tree; L=nt.links; b=nt.nodes['Principled BSDF']
    tc=nn(nt,'ShaderNodeTexCoord').outputs['Object']
    n=nn(nt,'ShaderNodeTexNoise'); n.inputs['Scale'].default_value=scale; n.inputs['Detail'].default_value=6; L.new(tc,n.inputs['Vector'])
    base=ramp(nt,n.outputs[0],[(.32,hexc(c1)),(.68,hexc(c2))])
    v=nn(nt,'ShaderNodeTexVoronoi',feature='DISTANCE_TO_EDGE'); v.inputs['Scale'].default_value=scale*4; L.new(tc,v.inputs['Vector'])
    cr=ramp(nt,v.outputs[0],[(0,(0,0,0)),(.14,(1,1,1))])
    mx=nn(nt,'ShaderNodeMix',data_type='RGBA',blend_type='MULTIPLY'); mx.inputs[0].default_value=crease
    L.new(base,mx.inputs[6]); L.new(cr,mx.inputs[7]); L.new(mx.outputs[2],b.inputs['Base Color'])
    bp=nn(nt,'ShaderNodeBump'); bp.inputs['Strength'].default_value=bump*min(1,crease*2.2); bp.inputs['Distance'].default_value=.08; L.new(cr,bp.inputs['Height'])
    bp2=nn(nt,'ShaderNodeBump'); bp2.inputs['Strength'].default_value=bump; bp2.inputs['Distance'].default_value=.12; L.new(n.outputs[0],bp2.inputs['Height']); L.new(bp.outputs[0],bp2.inputs['Normal'])
    L.new(bp2.outputs[0],b.inputs['Normal'])
    b.inputs['Roughness'].default_value=rough; b.inputs['Coat Weight'].default_value=.35; b.inputs['Coat Roughness'].default_value=.2
    b.inputs['Subsurface Weight'].default_value=sss; b.inputs['Subsurface Radius'].default_value=(.5,.25,.2); b.inputs['Subsurface Scale'].default_value=.4
    if vein or freckle:
        if freckle:
            v2=nn(nt,'ShaderNodeTexVoronoi'); v2.inputs['Scale'].default_value=scale*1.5; L.new(tc,v2.inputs['Vector']); msk=ramp(nt,v2.outputs[0],[(.13,(1,1,1)),(.2,(0,0,0))]); col=freckle
        else:
            d=nn(nt,'ShaderNodeTexNoise'); d.inputs['Scale'].default_value=scale*.8; L.new(tc,d.inputs['Vector'])
            vm=nn(nt,'ShaderNodeMix',data_type='VECTOR'); vm.inputs[0].default_value=.25; L.new(tc,vm.inputs[4]); L.new(d.outputs[1],vm.inputs[5])
            v2=nn(nt,'ShaderNodeTexVoronoi',feature='DISTANCE_TO_EDGE'); v2.inputs['Scale'].default_value=scale*.75; L.new(vm.outputs[1],v2.inputs['Vector']); msk=ramp(nt,v2.outputs[0],[(.0,(1,1,1)),(.045,(0,0,0))]); col=vein
        ml=nn(nt,'ShaderNodeMath',operation='MULTIPLY'); ml.inputs[1].default_value=vs; L.new(msk,ml.inputs[0])
        b.inputs['Emission Color'].default_value=(*hexc(col),1); L.new(ml.outputs[0],b.inputs['Emission Strength'])
    return m
def mat_pbr(col,metal=0,rough=.3,coat=0,em=None,es=0,wear=True):
    m,h=newmat(('pbr',col,metal,rough,coat,em,es))
    if h: return m
    nt=m.node_tree; b=nt.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(*hexc(col),1)
    b.inputs['Metallic'].default_value=metal; b.inputs['Coat Weight'].default_value=coat; b.inputs['Roughness'].default_value=rough
    if em: b.inputs['Emission Color'].default_value=(*hexc(em),1); b.inputs['Emission Strength'].default_value=es
    if wear:
        n=nn(nt,'ShaderNodeTexNoise'); n.inputs['Scale'].default_value=3; n.inputs['Detail'].default_value=8
        r=ramp(nt,n.outputs[0],[(.3,(rough*.7,)*3),(.7,(min(1,rough*1.5),)*3)]); nt.links.new(r,b.inputs['Roughness'])
    return m
def mat_ghost(col,s=1.5,base=.06,power=.35,tint=None):
    """see-through body: glows at grazing angles"""
    m,h=newmat(('ghost',col,s,base,power))
    if h: return m
    nt=m.node_tree; L=nt.links; nt.nodes.clear()
    lw=nn(nt,'ShaderNodeLayerWeight'); lw.inputs[0].default_value=power
    r=ramp(nt,lw.outputs[1],[(0,(base,)*3),(1,(1,1,1))])
    e=nn(nt,'ShaderNodeEmission'); e.inputs[0].default_value=(*hexc(col),1); e.inputs[1].default_value=s
    g=nn(nt,'ShaderNodeBsdfGlossy'); g.inputs['Roughness'].default_value=.12
    t=nn(nt,'ShaderNodeBsdfTransparent'); t.inputs[0].default_value=(*hexc(tint or '#ffffff'),1)
    a=nn(nt,'ShaderNodeMixShader'); a.inputs[0].default_value=.18; L.new(e.outputs[0],a.inputs[1]); L.new(g.outputs[0],a.inputs[2])
    x=nn(nt,'ShaderNodeMixShader'); L.new(r,x.inputs[0]); L.new(t.outputs[0],x.inputs[1]); L.new(a.outputs[0],x.inputs[2])
    L.new(x.outputs[0],nn(nt,'ShaderNodeOutputMaterial').inputs[0]); return m
def mat_membrane(col,s=2.5,ribs=7,fill=.25,col2=None):
    """uses UV: u root->tip, v leading->trailing"""
    m,h=newmat(('memb',col,s,ribs,fill,col2))
    if h: return m
    nt=m.node_tree; L=nt.links; nt.nodes.clear()
    def M(op,a,b=None):
        n=nn(nt,'ShaderNodeMath',operation=op)
        for i,x in enumerate((a,b)):
            if x is None: continue
            if isinstance(x,(int,float)): n.inputs[i].default_value=x
            else: L.new(x,n.inputs[i])
        return n.outputs[0]
    sp=nn(nt,'ShaderNodeSeparateXYZ'); L.new(nn(nt,'ShaderNodeTexCoord').outputs['UV'],sp.inputs[0]); u,v=sp.outputs[0],sp.outputs[1]
    rib=M('POWER',M('ABSOLUTE',M('COSINE',M('MULTIPLY',v,ribs*pi))),14)
    edge=M('ADD',M('POWER',u,10),M('ADD',M('POWER',v,18),M('POWER',M('SUBTRACT',1,v),18)))
    n=nn(nt,'ShaderNodeTexVoronoi',feature='DISTANCE_TO_EDGE'); n.inputs['Scale'].default_value=9; L.new(nn(nt,'ShaderNodeTexCoord').outputs['UV'],n.inputs['Vector'])
    cell=M('MULTIPLY',M('LESS_THAN',n.outputs[0],.025),.35)
    pat=M('MINIMUM',M('ADD',M('ADD',M('MULTIPLY',rib,.6),edge),M('ADD',cell,fill)),1.0)
    e=nn(nt,'ShaderNodeEmission'); e.inputs[1].default_value=s
    c=ramp(nt,u,[(0,hexc(col2 or col)),(1,hexc(col))]); L.new(c,e.inputs[0])
    t=nn(nt,'ShaderNodeBsdfTransparent'); x=nn(nt,'ShaderNodeMixShader'); L.new(M('MULTIPLY',pat,.85),x.inputs[0]); L.new(t.outputs[0],x.inputs[1]); L.new(e.outputs[0],x.inputs[2])
    L.new(x.outputs[0],nn(nt,'ShaderNodeOutputMaterial').inputs[0]); return m
# ---------------- geometry
def catmull(p,n=10):
    p=[V(x) for x in p]; q=[p[0]*2-p[1]]+p+[p[-1]*2-p[-2]]; out=[]
    for i in range(1,len(q)-2):
        a,b,c,d=q[i-1:i+3]
        for k in range(n):
            t=k/n; out.append(.5*((2*b)+(c-a)*t+(2*a-5*b+4*c-d)*t*t+(3*b-a-3*c+d)*t**3))
    return out+[p[-1]]
def frames(pts,up=(0,0,1)):
    fr=[]; up=V(up)
    for i,p in enumerate(pts):
        t=(pts[min(i+1,len(pts)-1)]-pts[max(i-1,0)]).normalized()
        s=up.cross(t); s=s.normalized() if s.length>1e-3 else V((0,1,0)); n=t.cross(s).normalized(); up=n if abs(t.z)>.8 else up
        fr.append((p,t,s,n))
    return fr
def tube(pts,rad,mat,seg=16,sub=8,w=1,h=1,warp=None,up=(0,0,1)):
    """rad: number, list along the control points, or f(u)"""
    P=catmull(pts,sub) if sub>1 else [V(x) for x in pts]
    if callable(rad): R=rad
    elif isinstance(rad,(list,tuple)):
        rl=rad
        def R(u):
            x=u*(len(rl)-1); i=min(int(x),len(rl)-2); f=x-i; return lerp(rl[i],rl[i+1],f*f*(3-2*f))
    else: R=lambda u:rad
    bm=bmesh.new(); rings=[]
    for i,(p,t,s,n) in enumerate(frames(P,up)):
        u=i/(len(P)-1); r=R(u)
        rings.append([bm.verts.new(p+(s*cos(a)*w+n*sin(a)*h)*r*(warp(u,a) if warp else 1)) for a in (tau*k/seg for k in range(seg))])
    for a,b in zip(rings,rings[1:]):
        for k in range(seg): bm.faces.new((a[k],a[(k+1)%seg],b[(k+1)%seg],b[k]))
    bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
    me=bpy.data.meshes.new('t'); bm.to_mesh(me); bm.free(); return add(me,mat)
def ball(loc,sc,mat,rot=(0,0,0),f=None,keep=None,thick=0,seg=40,ring=24):
    sc=(sc,)*3 if isinstance(sc,(int,float)) else sc
    bm=bmesh.new(); bmesh.ops.create_uvsphere(bm,u_segments=seg,v_segments=ring,radius=1)
    if keep:
        bmesh.ops.delete(bm,geom=[q for q in bm.faces if not keep(q.calc_center_median())],context='FACES')
    for v in bm.verts:
        c=v.co.copy()
        if f: c=c*f(c)
        v.co=V((c.x*sc[0],c.y*sc[1],c.z*sc[2]))
    me=bpy.data.meshes.new('b'); bm.to_mesh(me); bm.free(); o=add(me,mat); o.location=loc; o.rotation_euler=rot
    if thick:
        s=o.modifiers.new('s','SOLIDIFY'); s.thickness=thick; s.offset=1; b=o.modifiers.new('b','BEVEL'); b.width=thick*.35; b.segments=2; b.limit_method='ANGLE'
    return o
def cyl(a,b,r1,mat,r2=None,seg=20,bev=0):
    a,b=V(a),V(b); r2=r1 if r2 is None else r2
    bm=bmesh.new(); bmesh.ops.create_cone(bm,cap_ends=True,segments=seg,radius1=r1,radius2=max(r2,1e-4),depth=(b-a).length)
    me=bpy.data.meshes.new('c'); bm.to_mesh(me); bm.free(); o=add(me,mat); o.location=(a+b)/2; o.rotation_mode='QUATERNION'; o.rotation_quaternion=(b-a).to_track_quat('Z','Y')
    m=o.modifiers.new('b','BEVEL'); m.width=bev or min(r1,(b-a).length)*.12; m.segments=2; m.limit_method='ANGLE'
    m=o.modifiers.new('w','WEIGHTED_NORMAL'); return o
def torus(loc,R,r,mat,axis=(0,0,1),seg=48,ring=12):
    bm=bmesh.new(); vs=[[bm.verts.new(((R+r*cos(b))*cos(a),(R+r*cos(b))*sin(a),r*sin(b))) for b in (tau*j/ring for j in range(ring))] for a in (tau*i/seg for i in range(seg))]
    for i in range(seg):
        for j in range(ring): bm.faces.new((vs[i][j],vs[(i+1)%seg][j],vs[(i+1)%seg][(j+1)%ring],vs[i][(j+1)%ring]))
    me=bpy.data.meshes.new('r'); bm.to_mesh(me); bm.free(); o=add(me,mat); o.location=loc; o.rotation_mode='QUATERNION'; o.rotation_quaternion=V(axis).to_track_quat('Z','Y'); return o
def hull(pts,mat,bev=.05,mirror=False,smooth=False):
    out=[]
    for sgn in ((1,-1) if mirror else (1,)):
        bm=bmesh.new()
        for p in pts: bm.verts.new((p[0],p[1]*sgn,p[2]))
        r=bmesh.ops.convex_hull(bm,input=bm.verts); bmesh.ops.dissolve_limit(bm,angle_limit=.05,verts=bm.verts,edges=bm.edges)
        bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
        me=bpy.data.meshes.new('h'); bm.to_mesh(me); bm.free(); o=add(me,mat,smooth)
        if bev: m=o.modifiers.new('b','BEVEL'); m.width=bev; m.segments=2; m.limit_method='ANGLE'
        out.append(o)
    return out
def box(loc,sc,mat,rot=(0,0,0),bev=.05):
    o=hull([(x*sc[0]/2,y*sc[1]/2,z*sc[2]/2) for x in(-1,1) for y in(-1,1) for z in(-1,1)],mat,bev)[0]; o.location=loc; o.rotation_euler=rot; return o
def fin(lead,trail,mat,spar=None,sr=.06,n=24,m=16,billow=0,scallop=0,ns=4):
    A=catmull(lead,12); B=catmull(trail,12)
    def at(P,t): x=t*(len(P)-1); i=min(int(x),len(P)-2); return P[i].lerp(P[i+1],x-i)
    bm=bmesh.new(); uv=bm.loops.layers.uv.new('UVMap'); g=[]
    def pt(t,s):
        a,b=at(A,t),at(B,t); ss=s*(1-scallop*t*abs(sin(s*pi*ns))) if scallop else s
        p=a.lerp(b,ss); nrm=(at(A,1)-at(A,0)).cross(b-a); nrm=nrm.normalized() if nrm.length>1e-5 else V((0,0,1))
        return p+nrm*billow*sin(pi*s)*sin(pi*min(1,t*1.1))
    for i in range(n+1): g.append([bm.verts.new(pt(i/n,j/m)) for j in range(m+1)])
    for i in range(n):
        for j in range(m):
            f=bm.faces.new((g[i][j],g[i+1][j],g[i+1][j+1],g[i][j+1]))
            for l,(a,b) in zip(f.loops,((i,j),(i+1,j),(i+1,j+1),(i,j+1))): l[uv].uv=(a/n,b/m)
    me=bpy.data.meshes.new('f'); bm.to_mesh(me); bm.free(); add(me,mat)
    if spar:
        tube([at(A,k/6) for k in range(7)],lambda u:sr*(1-.75*u),spar,10,4)
        for q in range(1,ns): tube([pt(k/6*.96,q/ns) for k in range(7)],lambda u:sr*.55*(1-.8*u),spar,8,3)
def fur(loc,sc,mat,n=600,l=.35,r=.02,keep=None,droop=(0,0,0),rot=(0,0,0)):
    bm=bmesh.new(); R=Euler(rot).to_matrix(); k=0
    while k<n:
        d=V((random.gauss(0,1),random.gauss(0,1),random.gauss(0,1))).normalized()
        if keep and not keep(d): continue
        k+=1; p=V((d.x*sc[0],d.y*sc[1],d.z*sc[2])); nr=V((d.x/sc[0],d.y/sc[1],d.z/sc[2])).normalized()
        L=l*random.uniform(.6,1.2); tip=p+(nr+V(droop)+V((random.uniform(-.25,.25),)*3)).normalized()*L
        s=nr.orthogonal().normalized(); t=nr.cross(s); vs=[bm.verts.new(p+(s*cos(a)+t*sin(a))*r) for a in (0,2.1,4.2)]; mid=[bm.verts.new((p.lerp(tip,.55)+nr*L*.06)+(s*cos(a)+t*sin(a))*r*.7) for a in (0,2.1,4.2)]; e=bm.verts.new(tip)
        for i in range(3): bm.faces.new((vs[i],vs[(i+1)%3],mid[(i+1)%3],mid[i])); bm.faces.new((mid[i],mid[(i+1)%3],e))
    me=bpy.data.meshes.new('fur'); bm.to_mesh(me); bm.free(); o=add(me,mat); o.location=loc; o.rotation_euler=rot; return o
def trail(path,col,s=1.6,h=1.75,w=.34):
    """path: ground points; light wall like the game's"""
    P=[V(p) for p in path]; bm=bmesh.new(); rows=[]
    for i,p in enumerate(P):
        d1=(p-P[i-1]) if i else (P[1]-p); d2=(P[i+1]-p) if i<len(P)-1 else (p-P[i-1])
        d1.z=d2.z=0; d1.normalize(); d2.normalize(); t=(d1+d2).normalized(); sd=V((-t.y,t.x,0))*(w/2/max(.4,t.dot(d1)))
        rows.append([bm.verts.new(q) for q in (p-sd,p+sd,p+sd+V((0,0,h)),p-sd+V((0,0,h)))])
    for a,b in zip(rows,rows[1:]):
        for k in range(4): bm.faces.new((a[k],a[(k+1)%4],b[(k+1)%4],b[k]))
    bm.faces.new(rows[0]); bm.faces.new(rows[-1])
    me=bpy.data.meshes.new('tr'); bm.to_mesh(me); bm.free(); o=add(me,mat_glow(col,s*.62),False); CUR.remove(o); return o
def arc(a,b,h=3.75,n=24):
    a,b=V(a),V(b); return [a.lerp(b,i/n)+V((0,0,4*h*(i/n)*(1-i/n))) for i in range(n+1)]
def vehicle(loc,heading=0,pitch=0,col='#2f9bff'):
    before=set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=MESH+'prototype.gltf'); new=set(bpy.data.objects)-before
    e=bpy.data.objects.new('veh',None); bpy.context.collection.objects.link(e)
    for o in new:
        if o.parent is None: o.parent=e
    
    for o in new:
        for ms in o.material_slots:
            m=ms.material
            if not m or not m.node_tree: continue
            for nd in m.node_tree.nodes:
                if nd.type=='BSDF_PRINCIPLED':
                    c=nd.inputs['Emission Color'].default_value; 
                    if nd.inputs['Emission Strength'].default_value>0 and c[0]>.4 and c[2]<.35: c[:]=(*hexc(col),1); nd.inputs['Base Color'].default_value=(*hexc(col),1)
    e.rotation_mode='XYZ'; e.location=loc; e.rotation_euler=(pitch,0,heading+pi); return e
# ---------------- scene
def scene(cam,look,lens=45,key='#bcd8ff',rimA='#ff3fd0',rimB='#28d8ff',fstop=2.8,focus=None,sz=10,floor=True,city=True,energy=1,cell=5):
    sc=bpy.context.scene; look=V(look); cam=V(cam)
    w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; nt=w.node_tree; bg=nt.nodes['Background']
    n=nn(nt,'ShaderNodeTexNoise'); n.inputs['Scale'].default_value=2.6; n.inputs['Detail'].default_value=9; n.inputs['Distortion'].default_value=.7
    nt.links.new(nn(nt,'ShaderNodeTexCoord').outputs['Generated'],n.inputs['Vector'])
    nt.links.new(ramp(nt,n.outputs[0],[(.40,(.002,.001,.008)),(.56,(.03,.006,.075)),(.74,(.17,.035,.30))]),bg.inputs[0]); bg.inputs[1].default_value=.9
    if floor:
        bm=bmesh.new(); bmesh.ops.create_grid(bm,x_segments=1,y_segments=1,size=600); me=bpy.data.meshes.new('fl'); bm.to_mesh(me); bm.free(); o=add(me,None); CUR.remove(o); lc=bpy.data.collections.new('nolight'); lc.objects.link(o); lc.collection_objects[0].light_linking.link_state='EXCLUDE'
        m=bpy.data.materials.new('floor'); m.use_nodes=True; nt=m.node_tree; L=nt.links; me.materials.append(m); b=nt.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value=(.004,.005,.011,1); b.inputs['Roughness'].default_value=.16
        sp=nn(nt,'ShaderNodeSeparateXYZ'); L.new(nn(nt,'ShaderNodeTexCoord').outputs['Object'],sp.inputs[0]); mx=None
        for ax in (0,1):
            p=nn(nt,'ShaderNodeMath',operation='PINGPONG'); p.inputs[1].default_value=cell/2; L.new(sp.outputs[ax],p.inputs[0])
            q=nn(nt,'ShaderNodeMath',operation='LESS_THAN'); q.inputs[1].default_value=.055; L.new(p.outputs[0],q.inputs[0])
            if mx: z=nn(nt,'ShaderNodeMath',operation='MAXIMUM'); L.new(mx,z.inputs[0]); L.new(q.outputs[0],z.inputs[1]); mx=z.outputs[0]
            else: mx=q.outputs[0]
        z=nn(nt,'ShaderNodeMath',operation='MULTIPLY'); z.inputs[1].default_value=.75; L.new(mx,z.inputs[0])
        b.inputs['Emission Color'].default_value=(*hexc('#a9b4e6'),1); L.new(z.outputs[0],b.inputs['Emission Strength'])
    d=(look-cam); d.z=0; d.normalize(); sd=V((-d.y,d.x,0))
    if city:
        keep=list(CUR); rnd=random.Random(3); body=mat_pbr('#0a1020',.4,.35); 
        for i in range(44):
            c=cam+d*rnd.uniform(330,560)+sd*rnd.uniform(-330,330); W=rnd.uniform(22,36); H=rnd.uniform(35,125); g=mat_glow(rnd.choice(['#4fd8ff','#4fd8ff','#8ab6ff','#d85cff']),.55)
            box((c.x,c.y,H/2),(W,W,H),body,bev=0)
            for a in(-1,1):
                for q in(-1,1): box((c.x+a*W/2,c.y+q*W/2,H/2),(.8,.8,H),g,bev=0)
            for k in range(int(H/14)): box((c.x,c.y,8+k*14),(W+.6,W+.6,.7),g,bev=0)
        CUR[:]=keep
    def area(p,size,col,e):
        l=bpy.data.lights.new('l','AREA'); l.size=size; l.energy=e*energy; l.color=hexc(col); o=bpy.data.objects.new('l',l); bpy.context.collection.objects.link(o); o.location=p; o.rotation_euler=(look-V(p)).to_track_quat('-Z','Y').to_euler(); 
        if floor: o.light_linking.receiver_collection=lc
    k=(sz/10)**2
    area(look-d*sz*1.2+sd*sz*.9+V((0,0,sz*1.3)),sz*.8,key,1500*k)
    area(look+d*sz*1.1+sd*sz*.9+V((0,0,sz*.8)),sz*.6,rimA,2000*k)
    area(look+d*sz*1.1-sd*sz*1.0+V((0,0,sz*.7)),sz*.6,rimB,2000*k)
    area(look-d*sz*1.2-sd*sz*1.1+V((0,0,sz*.4)),sz*.9,'#7a86ff',380*k)
    c=bpy.data.cameras.new('c'); c.lens=lens; c.clip_end=2000; o=bpy.data.objects.new('cam',c); bpy.context.collection.objects.link(o); o.location=cam; o.rotation_euler=(look-cam).to_track_quat('-Z','Y').to_euler(); sc.camera=o
    c.dof.use_dof=True; c.dof.focus_distance=(V(focus or look)-cam).length; c.dof.aperture_fstop=fstop/ (sz/10)
def render(path,final=False,res=(1600,900)):
    sc=bpy.context.scene; r=sc.render; r.engine='CYCLES'; c=sc.cycles; c.device='CPU'
    c.samples=40 if final else 14; c.use_denoising=True; c.max_bounces=6; c.transparent_max_bounces=24; c.sample_clamp_indirect=6; c.caustics_reflective=False; c.caustics_refractive=False
    r.resolution_x,r.resolution_y=res; r.resolution_percentage=100 if final else 50
    r.image_settings.file_format='PNG'; r.filepath=path
    sc.view_settings.view_transform='Standard'; sc.view_settings.look='None'
    t=bpy.data.node_groups.new('comp','CompositorNodeTree'); t.interface.new_socket('Image',in_out='OUTPUT',socket_type='NodeSocketColor')
    rl=t.nodes.new('CompositorNodeRLayers'); g=t.nodes.new('CompositorNodeGlare'); o=t.nodes.new('NodeGroupOutput')
    g.inputs['Type'].default_value='Bloom'; g.inputs['Quality'].default_value='High'; g.inputs['Threshold'].default_value=.9; g.inputs['Strength'].default_value=.45; g.inputs['Size'].default_value=.55; g.inputs['Maximum'].default_value=8
    t.links.new(rl.outputs[0],g.inputs['Image']); t.links.new(g.outputs[0],o.inputs[0]); sc.compositing_node_group=t
    bpy.ops.render.render(write_still=True)
