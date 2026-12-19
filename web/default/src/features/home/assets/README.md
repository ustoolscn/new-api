The Hi AI logo and five client marks come from the sibling hi-codex project.

Product marks. Codex is the official color icon; Claude and DeepSeek place the
official mark in white on its brand color, like their app icons.
Source: @lobehub/icons-static-svg 1.95.1 (MIT).

The WorkBuddy PNG comes from the application icon in the Windows WorkBuddy 5.11.3 executable.

The Antigravity PNG comes from the application icon in the macOS Antigravity 2.36.0 app.

The homepage uses Cormorant Garamond and ZCOOL XiaoWei from Fontsource. Both font licenses are included in public/ocean-fonts.txt.

## 三牛奔腾

`charge.glb` is a custom Blender rig and gallop cycle. Keep the Hide UV layer on Thorax, Skull and Tail. It maps the back, belly and individual legs inside the opaque fur in `taurus.webp` and excludes the painted silhouette. The GLTF texture uses `flipY = false`. The front details from `charge.webp` use separate bind-pose coordinates for the face, ears and forelegs. The light along the back comes from the skinned normals and the view direction at each point on the surface.

The clip starts on the first keyed frame. Each 3.2 m stride in bind space plants the front left, front right, rear left and rear right hooves at phases 0, 0.135, 0.56 and 0.695. The corresponding ankle bones are FLC, FRC, RLC and RRC. Keep the Poll bone for the head dip.

`quarry.glb` contains scanned outcrops, two sizes of loose rocks and grass. The runtime adds finer individual blades, samples their roots against a 48 m repeating terrain strip and stamps hoof depressions in a rolling 16 m RG8 texture. Red stores signed displacement around 128. Green records the wider strip of bent grass around each foot. The track, clods, hoof locks and both sets of grass all move together.

`breakthrough.glb` holds a two-second Blender rigid-body bake sampled at 32 Hz. Only the first transition breaks through the cliff. The second tracks the hooves and pulls back as the herd enters the cave. The Escarpment skin has one bone per fragment (239 basalt pieces). The two UV components store a stone variation seed and distance to the impact centre. The fall, bounce and landing particles follow the same clock as the charging animals. Keep the bake aligned to the 6.4 m/s track speed in `bull-motion.ts`. The three GLBs use EXT_meshopt_compression with the decoder bundled in Three.js.

Poly Haven CC0 sources for geometry, diffuse, opacity and ground normal textures:

- [Coastal Cliff 02](https://polyhaven.com/a/coastal_cliff_02)
- [Namaqualand Cliff 02](https://polyhaven.com/a/namaqualand_cliff_02) by Dario Barresi and Rico Cilliers
- [Rock Face 01](https://polyhaven.com/a/rock_face_01) by Dario Barresi
- [Namaqualand Rocks 01](https://polyhaven.com/a/namaqualand_rocks_01) by Greg Zaal and Jenelle van Heerden
- [Grass Bermuda 01](https://polyhaven.com/a/grass_bermuda_01)
- [Grass Medium 01](https://polyhaven.com/a/grass_medium_01) by Rob Tuytel and Rico Cilliers
- [Grass Ground](https://polyhaven.com/a/grass_ground) by Charlotte Baglioni
- [Dry Ground Rocks](https://polyhaven.com/a/dry_ground_rocks) by Rob Tuytel

The caldera, pasture and quartz sky plates, vapor, basalt, charge and taurus WebP textures are generated artwork. The opening uses only a warm CSS gradient until the first full-size WebGL frame. Keep the caldera texture inside the scene so the camera establishes the horizon only once.
