# GrainForge

**Générateur d’échantillons granulaires pour la DEM, prêts à lancer dans [Rockable](https://github.com/richefeu/rockable) et [exaDEM](https://github.com/Collab4exaNBody/exaDEM).**

GrainForge est une application web 100 % locale : tout le calcul se fait dans le navigateur (JavaScript + three.js), sans installation ni compilation. On choisit un domaine, une granulométrie, une forme de grain et une méthode de génération, on visualise l’échantillon en 3D, puis on télécharge un dossier d’entrée Rockable ou exaDEM directement exécutable.

> *English summary: GrainForge is a fully client-side web app that builds granular samples (spheres, polyhedra, clumps, Voronoi/Laguerre tessellations…) and exports ready-to-run input files for Rockable and exaDEM. Run `./GrainForge.sh` (needs Python 3 and a recent browser). The interface is in French.*

![Tessellation de Voronoï dans un volume importé](exemples/gruyere-voronoi.png)

---

## Lancer GrainForge

Prérequis : **Python 3** (déjà présent sous Linux et macOS ; sous Windows via [python.org](https://www.python.org/downloads/) ou le Microsoft Store) et un **navigateur récent** (Firefox, Chrome, Edge, Safari). Aucune connexion internet n’est nécessaire : three.js est fourni dans `vendor/three`.

```sh
git clone https://github.com/Collab4exaNBody/GrainForge.git
cd GrainForge
./GrainForge.sh
```

| Système | Lancement |
|---|---|
| Linux | `./GrainForge.sh` (ou `python3 serveur.py`) |
| macOS | `./GrainForge.sh` dans un terminal, ou double-clic sur `GrainForge.command` (la première fois : clic droit > Ouvrir) |
| Windows | double-clic sur `GrainForge.bat` |

Le navigateur s’ouvre sur `http://127.0.0.1:8000/index.html`. Pour arrêter, `Ctrl+C` ou fermer la fenêtre du terminal.
Autre port : `./GrainForge.sh 8080` (si le port est occupé, le suivant libre est pris automatiquement).

**Pourquoi un petit serveur ?** Les navigateurs refusent de charger des modules JavaScript ouverts directement depuis un fichier (`file://`). Le serveur ne fait que servir les fichiers ; il ne calcule rien. N’importe quel serveur statique convient aussi : `python3 -m http.server`, `npx serve`, nginx…

### Utilisation en ligne

Le dépôt étant un site statique, il peut être publié tel quel avec **GitHub Pages** (Settings > Pages > *Deploy from a branch* > `main` / racine). L’application est alors accessible à l’adresse `https://collab4exanbody.github.io/GrainForge/`, sans rien installer.

---

## Utilisation pas à pas

1. **Domaine** : boîte (éventuellement périodique), cylindre, sphère, ou volume fermé importé (STL, OBJ ou forme Rockable `.shp`). Choix des parois : fermé, ouvert en haut, fond seul, coin, ou au choix.
2. **Granulométrie** : monodisperse, uniforme, loi puissance, Talbot/Fuller, log-normale, normale tronquée, classes discrètes, ou courbe de tamisat saisie point par point ; proportions en masse ou en nombre ; objectif en compacité ou en nombre de grains.
3. **Forme des grains** : sphère, sphérocylindre, parallélépipède arrondi, tétraèdre, octaèdre, dodécaèdre, icosaèdre, prisme, cailloux convexes aléatoires, clumps de sphères, agrégats fractals, forme importée (STL/OBJ/SHP) ou mélange de formes ; orientation aléatoire ou alignée.
4. **Méthode de génération** (voir ci-dessous), puis **Générer**. La vue 3D permet de tourner, couper selon x/y/z, colorer par taille/hauteur/forme, inspecter un grain par clic et exporter une image PNG. Le panneau du bas affiche la courbe granulométrique obtenue et les statistiques.
5. **Export** : choisir Rockable ou exaDEM, ajuster si besoin les paramètres matériau et numériques (pas de temps, raideurs… proposés automatiquement), et télécharger le zip.

La configuration complète peut être **enregistrée et rechargée** (fichier JSON) pour rejouer un échantillon ; elle est aussi incluse dans chaque zip exporté (`grainforge_config.json`).

### Méthodes de génération

| Méthode | Principe |
|---|---|
| Front d’avancement | Empilement dense et rapide de grains tangents (type Feng / Bagi / Löhner-Oñate). |
| Placement aléatoire séquentiel (RSA) | Grains placés du plus gros au plus petit sans recouvrement ; rapide, compacité limitée (≈ 0,38 en monodisperse). |
| Densification géométrique | Croissance des grains + suppression itérative des recouvrements (Gauss-Seidel) ; compacité 0,55 à 0,58. |
| Dépôt sous gravité | Chaque grain tombe et roule jusqu’à trois appuis ; lit stable, compacité ≈ 0,58. |
| Grains sur réseau | Réseaux cubique simple, CC, CFC, HC, avec perturbation optionnelle. |
| Tessellation de Voronoï / Laguerre (Lloyd) | Cellules polyédriques convexes pavant le domaine (y compris un volume importé), régularisées par Lloyd puis arrondies en sphéro-polyèdres ; gradients de taille (radial, axial, zone raffinée, points de contrôle) ; cellules jointives « collées » possibles. |
| Laguerre à volumes imposés | Tessellation de puissance dont les volumes de cellules suivent la granulométrie. |
| Tessellation d’un empilement dense | Tessellation radicale d’un empilement de sphères dense. |

Pour Rockable, une étape optionnelle de **préparation dynamique** (pluviation sous gravité ou compression isotrope asservie) peut être ajoutée au dossier exporté.

---

## Fichiers produits

### Rockable

| Fichier | Contenu |
|---|---|
| `input.txt` | Fichier de conf Rockable : paramètres, lois d’interaction, particules |
| `shapes.shp` | Formes (sphéro-polyèdres), y compris parois et conteneur |
| `drivingSystem.txt` | Pilotage des parois (si nécessaire) |
| `preparer.sh` | Préparation en deux étapes (si demandée) |
| `interfaces_stats.txt` | Statistiques des interfaces pour les cellules collées |
| `LISEZMOI.txt` | Récapitulatif et commande de lancement |

```sh
rockable input.txt        # puis visualisation : see conf0
```

### exaDEM

| Fichier | Contenu |
|---|---|
| `exaDEM_input.msp` | Fichier d’entrée exaDEM (domaine, parois / `register_surface`, lois de contact, pas de temps…) |
| `sample.xyz` | Positions et rayons (sphères) |
| `shapes.shp` + `sample.conf` | Formes et configuration (polyèdres) |
| `container.stl` | Conteneur importé (`register_stl_mesh`) |
| `LISEZMOI.txt` | Récapitulatif et commande de lancement |

```sh
exaDEM exaDEM_input.msp
mpirun -n 4 exaDEM exaDEM_input.msp
```

---

## Contenu du dépôt

```
GrainForge.sh        lanceur Linux / macOS
GrainForge.command   lanceur macOS (double-clic)
GrainForge.bat       lanceur Windows
serveur.py           petit serveur HTTP local (Python 3, bibliothèque standard)
index.html           interface
js/                  générateurs, géométrie, exports Rockable / exaDEM, visualisation
vendor/three/        three.js 0.187.0 (licence MIT)
exemples/            volume d’exemple (gruyere.stl + script), captures d’écran
```

`js/` en bref : `generators.js` (méthodes de génération, Voronoï/Laguerre), `packing.js`, `distributions.js` (granulométries), `shapes.js` (formes et import), `meshdomain.js` (volumes importés), `exporters.js` (Rockable, exaDEM), `viewer.js` (vue 3D), `vworker.js` (calcul des cellules en Web Workers), `app.js` (interface).

## Exemples

| | |
|---|---|
| ![Gradient de taille dans un cylindre](exemples/cylindre-gradient.png) | ![Zone raffinée](exemples/cylindre-zone-raffinee.png) |
| ![Cellules collées, profil radial](exemples/cylindre-radial-colle.png) | ![Parois en coin](exemples/parois-coin.png) |

## Licences

three.js est distribué sous licence MIT (`vendor/three/LICENSE`).
