# Glass Villa

The storefront loads one furnished Blender model. Three.js adds the landscape, planted terraces, doors, basins, taps and lighting. Coordinates are metres, Y up, with the entrance facing +Z. The panoramic image is generated scenery. The 18 editable tile faces are copied from local Kajaria catalogues. See `components/showroom/catalog.mjs` for source PDF names, pages, image indices and CERA product codes. Basin geometry uses catalogue dimensions. Finishes and fixtures are illustrative.

## Rebuild from the repository root

Use Python 3.11 with bpy 4.3 and NumPy, glTF Transform CLI 4.5, Node with the repository dependencies, and Poppler. Keep the GLB and matching lighting atlas together when replacing assets.

```sh
python3.11 scripts/villa/export.py /tmp/villa.glb
gltf-transform meshopt /tmp/villa.glb /tmp/villa.min.glb
gzip -9 -c /tmp/villa.min.glb > public/showroom/villa.glb.bin
node scripts/villa/atlas.mjs /tmp/villa
node scripts/villa/textures.mjs
node scripts/villa/extract.mjs
sh scripts/villa/pages.sh
node scripts/villa/check-route.mjs
node --test lib/villa.test.mjs
```

The exported Architecture mesh has one unique UV layout for two Cycles diffuse passes. The upper half of the atlas contains daylight and the lower half contains interior lighting. The atlas stores square-root encoded energy without the surface colour. The shader uses world metres for editable tiles and blends baked lighting via the theme switcher. Changing tile finishes leaves the baked shading in place. Rebuild both passes after geometry or receiver changes. Keep the default 2048 map size and 256 samples for release. On a Mac the bake uses the GPU and takes a few minutes. Furniture gets finer light than walls, and surfaces hidden from the camera route get almost none, so rebake after changing `path.mjs`. The wood and fabric masks in surfaces.webp come from ambientCG Wood049 and Fabric030 (CC0).

The GLB check follows 1,000 camera segments through the static scene. The route and detail shots are in `path.mjs`. Match room placement with `surfaces.mjs`. Recapture the clean canvas at each stop in both themes with default selections when visuals change. Save as `public/showroom/{room-id}-{day|night}.webp`. These static previews appear while loading or after WebGL context loss.

## Preview

Use `NEXT_PUBLIC_STOREFRONT_HOSTS=127.0.0.1,localhost npm run dev` and a clean browser profile. Scroll both ways. Check day and night, room details and the final pullback on wide and portrait screens. Compare changes and save a design. Verify that reloading restores local selections and both quote forms contain the correct items. The browser stores designs under `hanumant-villa-v1`. They do not sync across devices.
