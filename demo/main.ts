import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DDSLoader } from 'three/examples/jsm/loaders/DDSLoader.js';
import {
  IndexMode,
  IndexType,
  MCMLoader,
  ParsedMeshFile,
  VertexAttributeType,
  VertexSemantic,
} from 'threejs-mcm';

const viewportEl = document.getElementById('viewport')!;
const dropOverlayEl = document.getElementById('drop-overlay')!;
const sampleSelect = document.getElementById('sample-select') as HTMLSelectElement;
const fileInput = document.getElementById('file-input') as HTMLInputElement;
const ddsInput = document.getElementById('dds-input') as HTMLInputElement;
const ddsStatusEl = document.getElementById('dds-status')!;
const ddsClearBtn = document.getElementById('dds-clear') as HTMLButtonElement;
const materialModeSelect = document.getElementById('material-mode') as HTMLSelectElement;
const ddsModeOption = materialModeSelect.querySelector('option[value="dds"]') as HTMLOptionElement;
const lightRangeInput = document.getElementById('opt-light') as HTMLInputElement;
const lightValueEl = document.getElementById('light-value')!;
const flipUvCheckbox = document.getElementById('opt-flip-uv') as HTMLInputElement;
const wireframeCheckbox = document.getElementById('opt-wireframe') as HTMLInputElement;
const boundsCheckbox = document.getElementById('opt-bounds') as HTMLInputElement;
const rotateCheckbox = document.getElementById('opt-rotate') as HTMLInputElement;
const inspectorEl = document.getElementById('inspector')!;
const errorEl = document.getElementById('error')!;

// Scene setup (Three.js r125 compatible)
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0f172a);

const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 500);
camera.position.set(2.8, 2.2, 3.2);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
viewportEl.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;

// Bright studio lighting rig (all sides + hemisphere + ambient fill)
const ambientLight = new THREE.AmbientLight(0xffffff, 0.85);
scene.add(ambientLight);

const hemiLight = new THREE.HemisphereLight(0xffffff, 0xb0c4de, 1.2);
hemiLight.position.set(0, 12, 0);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
keyLight.position.set(6, 10, 8);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xffffff, 1.2);
fillLight.position.set(-8, 5, 6);
scene.add(fillLight);

const backLight = new THREE.DirectionalLight(0xe0f2fe, 1.1);
backLight.position.set(0, 6, -10);
scene.add(backLight);

const bounceLight = new THREE.DirectionalLight(0xf8fafc, 0.6);
bounceLight.position.set(0, -8, 2);
scene.add(bounceLight);

const sceneLights: Array<{ light: THREE.Light; baseIntensity: number }> = [
  { light: ambientLight, baseIntensity: 0.85 },
  { light: hemiLight, baseIntensity: 1.2 },
  { light: keyLight, baseIntensity: 1.8 },
  { light: fillLight, baseIntensity: 1.2 },
  { light: backLight, baseIntensity: 1.1 },
  { light: bounceLight, baseIntensity: 0.6 },
];

function applyLightingScale(scale: number): void {
  for (const entry of sceneLights) {
    entry.light.intensity = entry.baseIntensity * scale;
  }
  lightValueEl.textContent = `${scale.toFixed(1)}x`;
}
applyLightingScale(parseFloat(lightRangeInput.value));

const grid = new THREE.GridHelper(6, 12, 0x334155, 0x1e293b);
grid.position.y = -1.01;
scene.add(grid);

// Build a procedural UV orientation checkerboard texture (with "TOP" / "BOT" markers)
function createUvCheckerTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const cells = 8;
  const step = size / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f8fafc' : '#334155';
      ctx.fillRect(x * step, y * step, step, step);
    }
  }
  ctx.fillStyle = '#22c55e';
  ctx.fillRect(0, 0, size, 28);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('TOP (V = 1)', size / 2, 20);

  ctx.fillStyle = '#ef4444';
  ctx.fillRect(0, size - 28, size, 28);
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('BOTTOM (V = 0)', size / 2, size - 8);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.encoding = THREE.sRGBEncoding;
  return texture;
}

const uvCheckerTexture = createUvCheckerTexture();
const ddsLoader = new DDSLoader();
let loadedDdsTexture: THREE.CompressedTexture | null = null;

function formatDdsPixelFormat(format: THREE.PixelFormat | THREE.CompressedPixelFormat): string {
  switch (format) {
    case THREE.RGB_S3TC_DXT1_Format:
      return 'DXT1 (RGB)';
    case THREE.RGBA_S3TC_DXT1_Format:
      return 'DXT1 (RGBA)';
    case THREE.RGBA_S3TC_DXT3_Format:
      return 'DXT3 (RGBA)';
    case THREE.RGBA_S3TC_DXT5_Format:
      return 'DXT5 (RGBA)';
    case THREE.RGB_ETC1_Format:
      return 'ETC1';
    case THREE.RGBAFormat:
      return 'RGBA (uncompressed)';
    default:
      return `fmt(${format})`;
  }
}

function loadDdsFile(file: File, buffer: ArrayBuffer): void {
  const dds = ddsLoader.parse(buffer, true);
  if (!dds.format || !dds.mipmaps || dds.mipmaps.length === 0) {
    throw new Error(
      `Unsupported or invalid DDS file "${file.name}". Three.js r125 DDSLoader supports DXT1, DXT3, DXT5, ETC1, and uncompressed RGBA.`
    );
  }
  if (dds.isCubemap) {
    throw new Error(`"${file.name}" is a DDS cubemap; please provide a 2D DDS texture.`);
  }

  if (loadedDdsTexture) {
    loadedDdsTexture.dispose();
  }

  const texture = new THREE.CompressedTexture(
    dds.mipmaps as ImageData[],
    dds.width,
    dds.height,
    dds.format as THREE.CompressedPixelFormat
  );
  texture.minFilter = dds.mipmapCount === 1 ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.encoding = THREE.sRGBEncoding;
  texture.needsUpdate = true;

  loadedDdsTexture = texture;
  ddsModeOption.disabled = false;
  ddsClearBtn.disabled = false;
  ddsStatusEl.textContent = `${file.name} (${dds.width}x${dds.height}, ${dds.mipmapCount} mips, ${formatDdsPixelFormat(dds.format)})`;
  materialModeSelect.value = 'dds';
  renderCurrentBuffer(false);
}

function clearDdsTexture(): void {
  if (loadedDdsTexture) {
    loadedDdsTexture.dispose();
    loadedDdsTexture = null;
  }
  ddsInput.value = '';
  ddsModeOption.disabled = true;
  ddsClearBtn.disabled = true;
  ddsStatusEl.textContent = 'No DDS loaded';
  if (materialModeSelect.value === 'dds') {
    materialModeSelect.value = 'palette';
  }
  renderCurrentBuffer(false);
}

const MATERIAL_PALETTE: Record<string, number> = {
  top: 0x38bdf8,
  sides: 0xf59e0b,
  bottom: 0x64748b,
  stone_base: 0x64748b,
  gold_trim: 0xfbbf24,
  crystal_gem: 0x38bdf8,
  torus_surface: 0xa78bfa,
};

const FALLBACK_COLORS = [0x38bdf8, 0xa78bfa, 0x34d399, 0xfbbf24, 0xf472b6, 0xfb7185];

function makeMaterialResolver(mode: string, wireframe: boolean) {
  return (materialName: string, index: number): THREE.Material => {
    if (mode === 'normals') {
      return new THREE.MeshNormalMaterial({ wireframe });
    }
    if (mode === 'dds' && loadedDdsTexture) {
      return new THREE.MeshStandardMaterial({
        name: materialName,
        map: loadedDdsTexture,
        roughness: 0.55,
        metalness: 0.05,
        wireframe,
      });
    }
    if (mode === 'uv-checker') {
      return new THREE.MeshStandardMaterial({
        name: materialName,
        map: uvCheckerTexture,
        roughness: 0.5,
        metalness: 0.05,
        wireframe,
      });
    }
    if (mode === 'clay') {
      return new THREE.MeshStandardMaterial({
        name: materialName,
        color: 0xcbd5e1,
        roughness: 0.65,
        metalness: 0.05,
        wireframe,
      });
    }
    const color =
      MATERIAL_PALETTE[materialName] ?? FALLBACK_COLORS[index % FALLBACK_COLORS.length]!;
    return new THREE.MeshStandardMaterial({
      name: materialName,
      color,
      roughness: materialName === 'crystal_gem' ? 0.15 : 0.45,
      metalness: materialName === 'gold_trim' ? 0.75 : 0.15,
      wireframe,
    });
  };
}

let currentBuffer: ArrayBuffer | null = null;
let currentLabel = '';
let currentGroup: THREE.Group | null = null;
let currentBoundsHelper: THREE.Box3Helper | null = null;

function semanticLabel(hash: number): string {
  const known: Record<number, string> = {
    [VertexSemantic.Position]: 'kPosition',
    [VertexSemantic.Normal]: 'kNormal',
    [VertexSemantic.TextureCoords]: 'kTextureCoords',
    [VertexSemantic.VertexPrt0]: 'kVertexPrt0',
    [VertexSemantic.VertexPrt1]: 'kVertexPrt1',
    [VertexSemantic.VertexPrt2]: 'kVertexPrt2',
    [VertexSemantic.SkinWeights]: 'kSkinWeights',
    [VertexSemantic.SkinJoints]: 'kSkinJoints',
  };
  return known[hash] ?? `0x${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function formatInspector(label: string, byteLength: number, parsed: ParsedMeshFile): string {
  const lines: string[] = [];
  lines.push(`File: ${label} (${(byteLength / 1024).toFixed(2)} KB)`);
  lines.push(`Version: ${parsed.version} | Three.js: r${THREE.REVISION}`);
  lines.push(
    `Bounds Min: [${parsed.boundsMin.map((n) => n.toFixed(3)).join(', ')}]`,
    `Bounds Max: [${parsed.boundsMax.map((n) => n.toFixed(3)).join(', ')}]`
  );
  lines.push(
    `Buffers: ${parsed.buffers.length} | Datasets: ${parsed.vertexDataSets.length} | Submeshes: ${parsed.indexSpecs.length}`
  );
  lines.push('');
  lines.push('--- Submeshes (IndexBufferInfo) ---');
  parsed.indexSpecs.forEach((spec, idx) => {
    const modeName = IndexMode[spec.mode] ?? String(spec.mode);
    const typeName = IndexType[spec.type] ?? String(spec.type);
    const tris = spec.mode === IndexMode.Triangles ? ` (${spec.count / 3} tris)` : '';
    lines.push(
      `[${idx}] mat="${spec.material || '(none)'}" ${modeName} ${typeName} count=${spec.count}${tris} vds=${spec.vertexDataSet}`
    );
  });
  lines.push('');
  lines.push('--- VertexDataSets ---');
  parsed.vertexDataSets.forEach((vds, idx) => {
    lines.push(`[${idx}] numVertices=${vds.numVertices}`);
    for (const attr of vds.vertexSpecs) {
      const typeName = VertexAttributeType[attr.type] ?? String(attr.type);
      lines.push(
        `  - ${semanticLabel(attr.semantic)}: ${typeName}[${attr.components}] buf=${attr.buffer} off=${attr.offset} stride=${attr.stride}`
      );
    }
  });
  return lines.join('\n');
}

function showError(msg: string | null): void {
  if (!msg) {
    errorEl.style.display = 'none';
    errorEl.textContent = '';
  } else {
    errorEl.style.display = 'block';
    errorEl.textContent = msg;
  }
}

function disposeGroup(group: THREE.Group): void {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else {
        mesh.material.dispose();
      }
    }
  });
}

function renderCurrentBuffer(reframeCamera: boolean): void {
  if (!currentBuffer) return;

  try {
    showError(null);
    const loader = new MCMLoader();
    loader.setOptions({
      flipUVY: flipUvCheckbox.checked,
      materials: makeMaterialResolver(materialModeSelect.value, wireframeCheckbox.checked),
    });

    const group = loader.parse(currentBuffer);

    if (currentGroup) {
      scene.remove(currentGroup);
      disposeGroup(currentGroup);
    }
    if (currentBoundsHelper) {
      scene.remove(currentBoundsHelper);
      currentBoundsHelper.geometry.dispose();
      (currentBoundsHelper.material as THREE.Material).dispose();
      currentBoundsHelper = null;
    }

    currentGroup = group;
    scene.add(group);

    const bbox = group.userData.boundingBox as THREE.Box3;
    const parsed = group.userData.meshFile as ParsedMeshFile;

    currentBoundsHelper = new THREE.Box3Helper(bbox, new THREE.Color(0x38bdf8));
    currentBoundsHelper.visible = boundsCheckbox.checked;
    scene.add(currentBoundsHelper);

    inspectorEl.textContent = formatInspector(currentLabel, currentBuffer.byteLength, parsed);

    if (reframeCamera && !bbox.isEmpty()) {
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      bbox.getCenter(center);
      bbox.getSize(size);
      const maxDim = Math.max(size.x, size.y, size.z, 0.5);
      controls.target.copy(center);
      camera.position.set(center.x + maxDim * 1.4, center.y + maxDim * 1.0, center.z + maxDim * 1.6);
      controls.update();
      grid.position.y = bbox.min.y - 0.01;
    }
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

async function loadSampleUrl(url: string): Promise<void> {
  try {
    showError(null);
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Failed to fetch ${url}: HTTP ${resp.status}`);
    }
    currentBuffer = await resp.arrayBuffer();
    currentLabel = url.split('/').pop() ?? url;
    renderCurrentBuffer(true);
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

// UI event bindings
sampleSelect.addEventListener('change', () => {
  void loadSampleUrl(sampleSelect.value);
});

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  currentBuffer = await file.arrayBuffer();
  currentLabel = file.name;
  renderCurrentBuffer(true);
});

ddsInput.addEventListener('change', async () => {
  const file = ddsInput.files?.[0];
  if (!file) return;
  try {
    showError(null);
    const buffer = await file.arrayBuffer();
    loadDdsFile(file, buffer);
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
});

ddsClearBtn.addEventListener('click', () => clearDdsTexture());

lightRangeInput.addEventListener('input', () => {
  applyLightingScale(parseFloat(lightRangeInput.value));
});

materialModeSelect.addEventListener('change', () => renderCurrentBuffer(false));
flipUvCheckbox.addEventListener('change', () => renderCurrentBuffer(false));
wireframeCheckbox.addEventListener('change', () => renderCurrentBuffer(false));
boundsCheckbox.addEventListener('change', () => {
  if (currentBoundsHelper) currentBoundsHelper.visible = boundsCheckbox.checked;
});

// Drag & drop support (accepts .mcm/.mmf meshes and/or .dds textures, even dropped together)
viewportEl.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropOverlayEl.classList.add('visible');
});
viewportEl.addEventListener('dragleave', () => {
  dropOverlayEl.classList.remove('visible');
});
viewportEl.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropOverlayEl.classList.remove('visible');
  const files = Array.from(e.dataTransfer?.files ?? []);
  if (files.length === 0) return;

  try {
    showError(null);
    let meshUpdated = false;
    for (const file of files) {
      const lower = file.name.toLowerCase();
      const buffer = await file.arrayBuffer();
      if (lower.endsWith('.dds')) {
        loadDdsFile(file, buffer);
      } else {
        currentBuffer = buffer;
        currentLabel = file.name;
        meshUpdated = true;
      }
    }
    if (meshUpdated) {
      renderCurrentBuffer(true);
    }
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
});

// Resize handling
function handleResize(): void {
  const width = viewportEl.clientWidth;
  const height = viewportEl.clientHeight;
  camera.aspect = width / Math.max(height, 1);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}
window.addEventListener('resize', handleResize);
handleResize();

// Animation loop
function animate(): void {
  requestAnimationFrame(animate);
  if (currentGroup && rotateCheckbox.checked) {
    currentGroup.rotation.y += 0.005;
  }
  controls.update();
  renderer.render(scene, camera);
}
animate();

// Initial load
void loadSampleUrl(sampleSelect.value);
