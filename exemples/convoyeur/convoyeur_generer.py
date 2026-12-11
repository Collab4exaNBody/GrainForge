#!/usr/bin/env python3
"""Géométrie d'un convoyeur vibrant (unités : mètres).
Repère : x le long de la goulotte (0 = extrémité fermée, côté réservoir), y transverse, z vertical,
fond de la goulotte en z = 0. Paramètres modifiables ci-dessous."""
import math, struct, sys

# ---- paramètres ----
R      = 0.05    # rayon du fond en U (diamètre 10 cm)
HS     = 0.05    # hauteur des bords droits au-dessus de l'axe du U
LG     = 0.80    # longueur de la goulotte
# trémie pyramidale en V dans les deux directions, centrée sur le premier tiers
# la fente de sortie est exactement le haut de la goulotte sur le premier tiers (x de 0 à LG/3)
XC     = LG / 6                # axe de la trémie
LS, YS = LG / 6, R             # demi-longueur (x) et demi-largeur (y) de la fente de sortie
ZO     = R + HS                # la trémie repose sur les bords de la goulotte
LT, YT, ZT = LG / 6 + 0.12, 0.15, 0.40  # demi-longueur, demi-largeur et cote du haut de la trémie
XD     = LG            # axe du déversoir (sous l'extrémité ouverte)
ZD1, RD1 = -0.02, 0.08 # haut du déversoir conique
ZD2, RD2 = -0.15, 0.02 # bas du cône (sortie)
E      = 0.002   # retrait des volumes de remplissage par rapport aux parois
ZF     = 0.32    # niveau de remplissage de la trémie
NS     = 64      # segments par tour

def write_stl(path, tris, name):
    with open(path, 'wb') as f:
        f.write(name.encode().ljust(80, b' ')[:80]); f.write(struct.pack('<I', len(tris)))
        for a, b, c in tris:
            u = [b[i]-a[i] for i in range(3)]; v = [c[i]-a[i] for i in range(3)]
            n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]]
            l = math.sqrt(sum(x*x for x in n)) or 1
            f.write(struct.pack('<12fH', *[x/l for x in n], *a, *b, *c, 0))

def quad(t, a, b, c, d): t += [(a, b, c), (a, c, d)]

def u_profile(r, hs, n):
    """profil en U (y, z) d'un bord à l'autre, axe en z = R"""
    pts = [(-r, R + hs)]
    for k in range(n + 1):
        p = -math.pi/2 + math.pi*k/n
        pts.append((r*math.sin(p), R - r*math.cos(p)))
    pts.append((r, R + hs))
    return pts

def revolve(prof, cx, cy, n, inward=False):
    """surface de révolution d'un profil [(r, z)] (du bas vers le haut) autour de l'axe vertical (cx, cy)"""
    t = []
    for j in range(len(prof)-1):
        (r0, z0), (r1, z1) = prof[j], prof[j+1]
        for k in range(n):
            a0, a1 = 2*math.pi*k/n, 2*math.pi*(k+1)/n
            P = lambda r, a, z: (cx + r*math.cos(a), cy + r*math.sin(a), z)
            q = (P(r0, a0, z0), P(r0, a1, z0), P(r1, a1, z1), P(r1, a0, z1))
            if inward: q = q[::-1]
            quad(t, *q)
    return t

def disk(cx, cy, z, r, n, up):
    t = []
    for k in range(n):
        a0, a1 = 2*math.pi*k/n, 2*math.pi*(k+1)/n
        p0, p1 = (cx + r*math.cos(a0), cy + r*math.sin(a0), z), (cx + r*math.cos(a1), cy + r*math.sin(a1), z)
        t.append(((cx, cy, z), p0, p1) if up else ((cx, cy, z), p1, p0))
    return t

# ---- goulotte (surface ouverte, normales vers l'intérieur où sont les grains) ----
def goulotte():
    prof = u_profile(R, HS, NS // 2); t = []
    for j in range(len(prof)-1):
        (y0, z0), (y1, z1) = prof[j], prof[j+1]
        quad(t, (0, y0, z0), (LG, y0, z0), (LG, y1, z1), (0, y1, z1))
    c = (0, 0, R + HS/2)  # fond amont fermé
    for j in range(len(prof)-1):
        (y0, z0), (y1, z1) = prof[j], prof[j+1]
        t.append(((0, *c[1:]), (0, y1, z1), (0, y0, z0)))
    t.append(((0, *c[1:]), (0, prof[0][0], prof[0][1]), (0, prof[-1][0], prof[-1][1])))
    return t

def tremie_rect(z, e=0.0):
    """section rectangulaire de la trémie à la cote z (x0, x1, demi-largeur), retirée de e"""
    a = (z - ZO) / (ZT - ZO); hx = LS + a * (LT - LS)
    return XC - hx + e, XC + hx - e, YS + a * (YT - YS) - e

def box_between(b, t, outward=True):
    """solide fermé entre deux rectangles horizontaux b et t : (x0, x1, hy, z)"""
    def ring(x0, x1, hy, z): return [(x0, -hy, z), (x1, -hy, z), (x1, hy, z), (x0, hy, z)]
    B, T = ring(*b), ring(*t); tri = []
    for k in range(4):
        q = (B[k], B[(k+1) % 4], T[(k+1) % 4], T[k])
        quad(tri, *(q if outward else q[::-1]))
    quad(tri, *(B[::-1] if outward else B)); quad(tri, *(T if outward else T[::-1]))
    return tri

def reservoir():  # trémie pyramidale en V ouverte en bas (fente) et en haut
    t = box_between((*tremie_rect(ZO), ZO), (*tremie_rect(ZT), ZT), outward=False)
    return t[:8]  # les 4 parois seulement

def deversoir():  # entonnoir conique
    return revolve([(RD2, ZD2), (RD1, ZD1)], XD, 0, NS, inward=True)

# ---- volumes fermés à remplir avec GrainForge (normales sortantes, jeu E aux parois) ----
def _fill(with_trough, with_hopper):
    r = R - E; prof = u_profile(r, HS, NS // 2)   # U intérieur, du bord -y au bord +y, haut en z = ZO
    xs = XC + LS - E                              # fin de la fente
    X = [E, xs, LG - E] if with_hopper else [E, LG - E]
    t = []
    if with_trough:
        for a, b in zip(X[:-1], X[1:]):          # paroi en U
            for j in range(len(prof) - 1):
                (y0, z0), (y1, z1) = prof[j], prof[j+1]
                quad(t, (a, y0, z0), (a, y1, z1), (b, y1, z1), (b, y0, z0))
        x0 = X[-2] if with_hopper else E          # dessus plat hors de la fente
        quad(t, (x0, -r, ZO), (LG - E, -r, ZO), (LG - E, r, ZO), (x0, r, ZO))
        for x, sgn in ((E, -1), (LG - E, 1)):     # fonds amont et aval
            c = (x, 0, R)
            for j in range(len(prof)):
                (y0, z0), (y1, z1) = prof[j], prof[(j+1) % len(prof)]
                t.append((c, (x, y0, z0), (x, y1, z1)) if sgn > 0 else (c, (x, y1, z1), (x, y0, z0)))
    if with_hopper:
        zb = ZO if with_trough else ZO + E
        b = (*tremie_rect(ZO, E), zb); top = (*tremie_rect(ZF, E), ZF)
        h = box_between(b, top)
        t += h[:8] + h[10:]                       # parois + couvercle
        if not with_trough: t += h[8:10]          # fond de la trémie seule
    return t

if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else '.'
    parts = {'goulotte': goulotte(), 'tremie': reservoir(), 'deversoir': deversoir()}
    for k, t in parts.items(): write_stl(f'{out}/convoyeur_{k}.stl', t, k)
    write_stl(f'{out}/convoyeur_complet.stl', sum(parts.values(), []), 'convoyeur')
    write_stl(f'{out}/remplissage_complet.stl', _fill(True, True), 'goulotte_et_tremie')
    write_stl(f'{out}/remplissage_goulotte.stl', _fill(True, False), 'goulotte')
    write_stl(f'{out}/remplissage_tremie.stl', _fill(False, True), 'tremie')
    print('ok')
