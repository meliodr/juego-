"""Bake the original cloud volumes into a lit opacity atlas. Requires NumPy and Pillow."""
from pathlib import Path
import numpy as np
from PIL import Image

WIDTH, HEIGHT = 288, 192
N = 76
axis = np.linspace(-1, 1, N, dtype=np.float32)
X, Y, Z = np.meshgrid(axis, axis, axis, indexing="ij")
rng = np.random.default_rng(73051)


def sample(field, x, y, z):
    top = field.shape[0] - 1
    xx, yy, zz = [np.clip(v, 0, top - .0001) for v in (x, y, z)]
    a, b, c = [v.astype(np.int32) for v in (xx, yy, zz)]
    u, v, w = xx-a, yy-b, zz-c
    low = ((1-u)*field[a,b,c] + u*field[a+1,b,c])*(1-v) + ((1-u)*field[a,b+1,c]+u*field[a+1,b+1,c])*v
    high = ((1-u)*field[a,b,c+1] + u*field[a+1,b,c+1])*(1-v) + ((1-u)*field[a,b+1,c+1]+u*field[a+1,b+1,c+1])*v
    return low*(1-w)+high*w


def volume(number):
    shape = np.full_like(X,-3)
    for i in range(35):
        cx, cz = rng.uniform(-.70,.70),rng.uniform(-.46,.46)
        radial = np.sqrt((cx/.87)**2+(cz/.75)**2)
        r = rng.uniform(.115,.31)*(1-.17*radial)
        cy = -.17+max(0,1-radial)*rng.uniform(.10,.51)
        if i == 0:
            cx,cy,cz,r = 0,.02,0,.48
        radius = np.sqrt(((X-cx)/1.12)**2+((Y-cy)/(1+.13*number))**2+((Z-cz)/.96)**2)
        shape = np.maximum(shape,r-radius)
    turbulence = np.zeros_like(X)
    for resolution, amplitude in [(9,.13),(22,.065),(47,.029),(72,.011)]:
        noise = rng.random((resolution,)*3,dtype=np.float32)
        turbulence += (sample(noise,*[(v+1)*.5*(resolution-1) for v in (X,Y,Z)])-.5)*amplitude*2
    base = np.minimum(shape, Y+.30+.035*np.sin(X*9+Z*5))
    density = np.clip((base+turbulence)*12,0,1).astype(np.float32)
    # Empty space around the volume prevents an edge voxel from stretching out of a bank.
    edge = np.maximum(np.maximum(np.abs(X), np.abs(Y)), np.abs(Z))
    density *= np.clip((1-edge)/.095,0,1)
    def read(field,x,y,z):
        return sample(field,*[(v+1)*((N-1)/2) for v in (x,y,z)])
    depth = np.zeros_like(X)
    for t in np.arange(.055,.93,.085):
        depth += read(density,X-.48*t,Y+.82*t,Z+.29*t)*.085
    lighting = .24+.13*(Y+.4)+.72*np.exp(-5.3*depth)
    return density, lighting


def render(density, lighting, angle):
    u,v=np.meshgrid(np.linspace(-1.12,1.12,WIDTH),np.linspace(1.03,-1.03,HEIGHT))
    transmission=np.ones_like(u)
    light=np.zeros_like(u)
    si,co=np.sin(angle),np.cos(angle)
    for dist in np.linspace(1.02,-1.02,76):
        coords=[(a+1)*((N-1)/2) for a in (u,v*co+dist*si,dist*co-v*si)]
        opacity=1-np.exp(-sample(density,*coords)*.19)
        light += transmission*opacity*sample(lighting,*coords)
        transmission *= 1-opacity
    alpha=1-transmission
    light=np.clip(light/np.maximum(.0001,alpha),0,1)
    rgba=np.stack([light,light,light,alpha],axis=2)
    return Image.fromarray(np.uint8(np.round(255*rgba)))


if __name__ == "__main__":
    atlas=Image.new("RGBA",(WIDTH*4,HEIGHT*2))
    for i in range(4):
        density,light=volume(i)
        for row,angle in enumerate((.04,1.36)):
            atlas.paste(render(density,light,angle),(i*WIDTH,row*HEIGHT))
    target=Path(__file__).resolve().parents[1]/"public/assets/sky/cumulus.webp"
    atlas.save(target,lossless=True,method=5)
