# threejs-mcm

A zero-dependency Three.js loader for the [`cmdrf/molecular-meshfile`](https://github.com/cmdrf/molecular-meshfile) (`.mcm` / `.mmf`) binary 3D mesh format, compatible with **Three.js r125 and newer** (`three >= 0.125.0`).

## Features

- **Three.js r125+ compatible:** Includes a built-in IEEE 754 binary16 (half-float) to float32 decoder so `molecularmeshcompiler`'s default 16-bit half-float normals work in Three.js r125 (WebGL1 & WebGL2) without requiring `Float16BufferAttribute`.
- **Blender `.obj` → `.mcm` workflow ready:** Automatically flips V texture coordinates (`flipUVY: true` by default) to reverse `molecular-util`'s `1 - v` inversion so standard Three.js `TextureLoader` textures (`flipY = true`) map upright out of the box.
- **Full `molecular-meshfile` v1 support:**
  - Multiple `VertexDataSet`s (shared across submeshes without duplicating `BufferAttribute`s)
  - Multiple `IndexBufferInfo` submeshes with per-submesh material resolution
  - Tightly packed (zero-copy `TypedArray` views) and interleaved vertex buffers
  - All vertex attribute types (`Float`, `Half`, `Int8`, `UInt8`, `Int16`, `UInt16`, `Int32`, `UInt32`)
  - All index types (`UInt8`, `UInt16`, `UInt32`) with byte offsets
  - Draw modes: `Triangles`, `TriangleStrip` & `TriangleFan` (expanded to triangle lists), `Lines`, `LineStrip`, `Points`
  - Precomputed Radiance Transfer (`prt0`, `prt1`, `prt2`) and skinning (`skinIndex`, `skinWeight` with `-1` joint sanitization)
  - Precomputed file AABB exposed on `group.userData.boundingBox`

## Installation

```bash
npm install threejs-mcm
```

`three` (`>= 0.125.0`) is a peer dependency.

## Usage

```ts
import * as THREE from 'three';
import { MCMLoader } from 'threejs-mcm';

const loader = new MCMLoader();

// Optional: map material names stored in the .mcm file to Three.js materials
loader.setMaterials({
  stone_base: new THREE.MeshStandardMaterial({ color: 0x64748b }),
  gold_trim: new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.8, roughness: 0.2 }),
  crystal_gem: new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15 }),
});

// Promise API
const group = await loader.loadAsync('/models/pedestal-crystal.mcm');
scene.add(group);

// Precomputed bounding box from the file header:
const bounds: THREE.Box3 = group.userData.boundingBox;
```

You can also pass a resolver callback or parse an `ArrayBuffer` directly:

```ts
const loader = new MCMLoader(undefined, {
  flipUVY: true, // set false if using flipY=false textures (e.g., KTX/DDS)
  materials: (materialName, submeshIndex) =>
    new THREE.MeshStandardMaterial({ name: materialName }),
});

const group = loader.parse(arrayBuffer);
```

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `flipUVY` | `boolean` | `true` | Invert V (`v -> 1 - v`) on `kTextureCoords` to match Three.js's default `Texture.flipY = true`. |
| `materials` | `Record<string, Material> \| ((name, index) => Material)` | `undefined` | Resolve `IndexBufferInfo.material` names to Three.js materials. Defaults to a shared `MeshStandardMaterial` per unique material name. |
| `useFloat16BufferAttribute` | `boolean` | `false` | Use `THREE.Float16BufferAttribute` for `kHalf` attributes when available at runtime (Three.js r148+). Falls back to Float32 decoding on r125. |
| `semanticMap` | `Record<number, string>` | built-in map | Override or extend semantic hash → `BufferGeometry` attribute name mappings. |
| `sanitizeSkinJoints` | `boolean` | `true` | Forces `normalized = false` on `kSkinJoints` and clamps `-1` unused slots to `0` (`Uint16BufferAttribute`). |

## Low-Level Binary Parser

For inspecting `.mcm` files or parsing inside a Web Worker without Three.js:

```ts
import { parseMeshFile } from 'threejs-mcm';

const parsed = parseMeshFile(arrayBuffer);
console.log(parsed.boundsMin, parsed.boundsMax, parsed.indexSpecs);
```

## Development & Demo

```bash
npm install
npm test        # Run Vitest unit & real-fixture round-trip tests
npm run typecheck
npm run build   # Build ESM, CJS, and .d.ts into dist/
npm run dev     # Launch interactive Three.js r125 demo viewer
```

## License

MIT
