import numpy as np, trimesh
from skimage.measure import marching_cubes
rng=np.random.default_rng(42); L=10.0
holes=[]
for _ in range(20000):
    r=rng.uniform(0.6,1.9); c=rng.uniform(-0.6*r, L+0.6*r, 3)
    if all(np.linalg.norm(c-h[0])>r+h[1]+0.35 for h in holes): holes.append((c,r))
    if len(holes)>=40: break
h=0.1; ax=np.arange(-0.337,L+0.337,h)
X,Y,Z=np.meshgrid(ax,ax,ax,indexing='ij'); P=np.stack([X,Y,Z],-1)
q=np.abs(P-L/2)-L/2; box=np.linalg.norm(np.maximum(q,0),axis=-1)+np.minimum(q.max(-1),0)
sph=np.full(X.shape,np.inf)
for c,r in holes: sph=np.minimum(sph,np.linalg.norm(P-c,axis=-1)-r)
sdf=np.maximum(box,-sph)
v,f,_,_=marching_cubes(sdf,0.0,spacing=(h,h,h)); v+=ax[0]
m=trimesh.Trimesh(v,f,process=True)
if m.volume<0: m.invert()
try:
    m2=m.simplify_quadric_decimation(face_count=40000)
    if m2.is_watertight: m=m2
except Exception as e: print('no decimation',e)
if m.volume<0: m.invert()
print('holes',len(holes),'open at surface',sum(any(c[k]-r<0 or c[k]+r>L for k in range(3)) for c,r in holes))
print('faces',len(m.faces),'watertight',m.is_watertight,'volume',round(m.volume,2),'porosity',round(1-m.volume/L**3,3),'bodies',len(m.split(only_watertight=False)))
m.export('/home/user/gruyere/gruyere.stl')
