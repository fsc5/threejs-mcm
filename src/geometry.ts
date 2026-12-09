import * as THREE from 'three';
import {
  DEFAULT_SEMANTIC_MAP,
  INDEX_TYPE_BYTE_SIZE,
  IndexMode,
  IndexType,
  VERTEX_TYPE_BYTE_SIZE,
  VertexAttributeType,
  VertexSemantic,
} from './constants';
import { decodeHalfFloat, decodeHalfFloatArray } from './halfFloat';
import { ParsedBuffer, ParsedMeshFile, ParsedVertexDataSet, ParsedVertexSpec } from './parser';

export type MaterialResolver =
  | Record<string, THREE.Material>
  | ((materialName: string, submeshIndex: number) => THREE.Material);

export interface MCMLoaderOptions {
  /**
   * Flip the V texture coordinate (`v -> 1 - v`) on `kTextureCoords` attributes.
   * `molecularmeshcompiler` inverts V during OBJ/COLLADA import to match top-left origin textures;
   * Three.js `TextureLoader` defaults to `flipY = true` (bottom-left origin), so flipping V back
   * ensures standard Three.js textures appear upright. Set to `false` for `flipY = false` textures.
   * @default true
   */
  flipUVY?: boolean;

  /**
   * Use `THREE.Float16BufferAttribute` for `kHalf` attributes when available at runtime
   * (Three.js r148+). Falls back to CPU float16->float32 decoding on Three.js r125 or when false.
   * @default false
   */
  useFloat16BufferAttribute?: boolean;

  /**
   * Optional map or resolver callback mapping `IndexBufferInfo.material` names to Three.js materials.
   */
  materials?: MaterialResolver;

  /**
   * Optional overrides or additions mapping `VertexAttributeInfo.semantic` hashes to
   * Three.js `BufferGeometry` attribute names.
   */
  semanticMap?: Record<number, string>;

  /**
   * Sanitize `kSkinJoints` attributes for Three.js `SkinnedMesh`: forces `normalized = false`
   * (overriding `MeshCompiler`'s hardcoded `normalized = true`) and clamps negative joint
   * indices (such as `-1` unused slots from `ColladaToMesh`) to `0` in a `Uint16BufferAttribute`.
   * @default true
   */
  sanitizeSkinJoints?: boolean;
}

type TypedArray =
  | Float32Array
  | Int8Array
  | Uint8Array
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array;

type Float16BufferAttributeCtor = new (
  array: Uint16Array,
  itemSize: number,
  normalized?: boolean
) => THREE.BufferAttribute;

function getFloat16BufferAttributeCtor(): Float16BufferAttributeCtor | undefined {
  return (THREE as unknown as { Float16BufferAttribute?: Float16BufferAttributeCtor })
    .Float16BufferAttribute;
}

function resolveAttributeName(semantic: number, customMap?: Record<number, string>): string {
  if (customMap && semantic in customMap) {
    return customMap[semantic]!;
  }
  if (semantic in DEFAULT_SEMANTIC_MAP) {
    return DEFAULT_SEMANTIC_MAP[semantic]!;
  }
  return `attr_${(semantic >>> 0).toString(16).padStart(8, '0')}`;
}

function readScalar(view: DataView, byteOffset: number, type: VertexAttributeType): number {
  switch (type) {
    case VertexAttributeType.Float:
      return view.getFloat32(byteOffset, true);
    case VertexAttributeType.Int8:
      return view.getInt8(byteOffset);
    case VertexAttributeType.UInt8:
      return view.getUint8(byteOffset);
    case VertexAttributeType.Int16:
      return view.getInt16(byteOffset, true);
    case VertexAttributeType.UInt16:
      return view.getUint16(byteOffset, true);
    case VertexAttributeType.Int32:
      return view.getInt32(byteOffset, true);
    case VertexAttributeType.UInt32:
      return view.getUint32(byteOffset, true);
    case VertexAttributeType.Half:
      return decodeHalfFloat(view.getUint16(byteOffset, true));
  }
}

function normalizeIntegerScalar(value: number, type: VertexAttributeType): number {
  switch (type) {
    case VertexAttributeType.Int8:
      return Math.max(value / 127, -1);
    case VertexAttributeType.UInt8:
      return value / 255;
    case VertexAttributeType.Int16:
      return Math.max(value / 32767, -1);
    case VertexAttributeType.UInt16:
      return value / 65535;
    case VertexAttributeType.Int32:
      return Math.max(value / 2147483647, -1);
    case VertexAttributeType.UInt32:
      return value / 4294967295;
    case VertexAttributeType.Float:
    case VertexAttributeType.Half:
      return value;
  }
}

function createTypedArrayForVertexType(type: VertexAttributeType, length: number): TypedArray {
  switch (type) {
    case VertexAttributeType.Float:
      return new Float32Array(length);
    case VertexAttributeType.Int8:
      return new Int8Array(length);
    case VertexAttributeType.UInt8:
      return new Uint8Array(length);
    case VertexAttributeType.Int16:
      return new Int16Array(length);
    case VertexAttributeType.UInt16:
    case VertexAttributeType.Half:
      return new Uint16Array(length);
    case VertexAttributeType.Int32:
      return new Int32Array(length);
    case VertexAttributeType.UInt32:
      return new Uint32Array(length);
  }
}

function createAlignedTypedView(
  buf: ParsedBuffer,
  localByteOffset: number,
  count: number,
  type: VertexAttributeType
): TypedArray {
  const elemBytes = VERTEX_TYPE_BYTE_SIZE[type];
  const byteLength = count * elemBytes;
  const absByteOffset = buf.data.byteOffset + localByteOffset;

  // If aligned to element size, return a zero-copy view over the original ArrayBuffer
  if (absByteOffset % elemBytes === 0) {
    const ab = buf.data.buffer;
    switch (type) {
      case VertexAttributeType.Float:
        return new Float32Array(ab, absByteOffset, count);
      case VertexAttributeType.Int8:
        return new Int8Array(ab, absByteOffset, count);
      case VertexAttributeType.UInt8:
        return new Uint8Array(ab, absByteOffset, count);
      case VertexAttributeType.Int16:
        return new Int16Array(ab, absByteOffset, count);
      case VertexAttributeType.UInt16:
      case VertexAttributeType.Half:
        return new Uint16Array(ab, absByteOffset, count);
      case VertexAttributeType.Int32:
        return new Int32Array(ab, absByteOffset, count);
      case VertexAttributeType.UInt32:
        return new Uint32Array(ab, absByteOffset, count);
    }
  }

  // Fallback for unaligned byte offsets: copy bytes into a fresh aligned ArrayBuffer
  const copy = new Uint8Array(byteLength);
  copy.set(buf.data.subarray(localByteOffset, localByteOffset + byteLength));
  switch (type) {
    case VertexAttributeType.Float:
      return new Float32Array(copy.buffer);
    case VertexAttributeType.Int8:
      return new Int8Array(copy.buffer);
    case VertexAttributeType.UInt8:
      return copy;
    case VertexAttributeType.Int16:
      return new Int16Array(copy.buffer);
    case VertexAttributeType.UInt16:
    case VertexAttributeType.Half:
      return new Uint16Array(copy.buffer);
    case VertexAttributeType.Int32:
      return new Int32Array(copy.buffer);
    case VertexAttributeType.UInt32:
      return new Uint32Array(copy.buffer);
  }
}

function deinterleaveToFloat32(
  buf: ParsedBuffer,
  spec: ParsedVertexSpec,
  numVertices: number,
  effectiveStride: number,
  applyNormalization: boolean
): Float32Array {
  const view = new DataView(buf.data.buffer, buf.data.byteOffset, buf.data.byteLength);
  const elemBytes = VERTEX_TYPE_BYTE_SIZE[spec.type];
  const out = new Float32Array(numVertices * spec.components);

  for (let v = 0; v < numVertices; v++) {
    const base = spec.offset + v * effectiveStride;
    for (let c = 0; c < spec.components; c++) {
      let val = readScalar(view, base + c * elemBytes, spec.type);
      if (applyNormalization) {
        val = normalizeIntegerScalar(val, spec.type);
      }
      out[v * spec.components + c] = val;
    }
  }
  return out;
}

function deinterleaveRaw(
  buf: ParsedBuffer,
  spec: ParsedVertexSpec,
  numVertices: number,
  effectiveStride: number
): TypedArray {
  const view = new DataView(buf.data.buffer, buf.data.byteOffset, buf.data.byteLength);
  const elemBytes = VERTEX_TYPE_BYTE_SIZE[spec.type];
  const out = createTypedArrayForVertexType(spec.type, numVertices * spec.components);

  for (let v = 0; v < numVertices; v++) {
    const base = spec.offset + v * effectiveStride;
    for (let c = 0; c < spec.components; c++) {
      const bytePos = base + c * elemBytes;
      const outIdx = v * spec.components + c;
      switch (spec.type) {
        case VertexAttributeType.Float:
          out[outIdx] = view.getFloat32(bytePos, true);
          break;
        case VertexAttributeType.Int8:
          out[outIdx] = view.getInt8(bytePos);
          break;
        case VertexAttributeType.UInt8:
          out[outIdx] = view.getUint8(bytePos);
          break;
        case VertexAttributeType.Int16:
          out[outIdx] = view.getInt16(bytePos, true);
          break;
        case VertexAttributeType.UInt16:
        case VertexAttributeType.Half:
          out[outIdx] = view.getUint16(bytePos, true);
          break;
        case VertexAttributeType.Int32:
          out[outIdx] = view.getInt32(bytePos, true);
          break;
        case VertexAttributeType.UInt32:
          out[outIdx] = view.getUint32(bytePos, true);
          break;
      }
    }
  }
  return out;
}

function buildVertexAttribute(
  buf: ParsedBuffer,
  spec: ParsedVertexSpec,
  numVertices: number,
  options: Required<Pick<MCMLoaderOptions, 'flipUVY' | 'useFloat16BufferAttribute' | 'sanitizeSkinJoints'>>,
  interleavedCache: Map<string, THREE.InterleavedBuffer>
): THREE.BufferAttribute | THREE.InterleavedBufferAttribute {
  const elemBytes = VERTEX_TYPE_BYTE_SIZE[spec.type];
  const itemBytes = spec.components * elemBytes;
  const effectiveStride = spec.stride === 0 ? itemBytes : spec.stride;
  const isInterleaved = spec.stride !== 0 && spec.stride !== itemBytes;

  // OpenGL ignores `normalized` on floating-point vertex attributes
  const isFloatType =
    spec.type === VertexAttributeType.Float || spec.type === VertexAttributeType.Half;
  const normalized = isFloatType ? false : spec.normalized;

  // 1. Skin joints sanitization: force normalized = false, clamp negative (-1) -> 0
  if (spec.semantic === VertexSemantic.SkinJoints && options.sanitizeSkinJoints) {
    const view = new DataView(buf.data.buffer, buf.data.byteOffset, buf.data.byteLength);
    const out = new Uint16Array(numVertices * spec.components);
    for (let v = 0; v < numVertices; v++) {
      const base = spec.offset + v * effectiveStride;
      for (let c = 0; c < spec.components; c++) {
        const raw = readScalar(view, base + c * elemBytes, spec.type);
        out[v * spec.components + c] = raw < 0 ? 0 : raw & 0xffff;
      }
    }
    return new THREE.Uint16BufferAttribute(out, spec.components);
  }

  // 2. UV V-flip (`v -> 1 - v`): always outputs a fresh Float32Array (never mutates input ArrayBuffer)
  const needsUVFlip =
    spec.semantic === VertexSemantic.TextureCoords && options.flipUVY && spec.components >= 2;
  if (needsUVFlip) {
    let floats: Float32Array;
    if (!isInterleaved && spec.type === VertexAttributeType.Float) {
      const view = createAlignedTypedView(
        buf,
        spec.offset,
        numVertices * spec.components,
        VertexAttributeType.Float
      ) as Float32Array;
      floats = new Float32Array(view);
    } else if (!isInterleaved && spec.type === VertexAttributeType.Half) {
      const halfView = createAlignedTypedView(
        buf,
        spec.offset,
        numVertices * spec.components,
        VertexAttributeType.Half
      ) as Uint16Array;
      floats = decodeHalfFloatArray(halfView);
    } else {
      floats = deinterleaveToFloat32(buf, spec, numVertices, effectiveStride, normalized);
    }

    for (let v = 0; v < numVertices; v++) {
      const vIdx = v * spec.components + 1;
      floats[vIdx] = 1.0 - floats[vIdx]!;
    }
    return new THREE.Float32BufferAttribute(floats, spec.components);
  }

  // 3. Half-float (`kHalf`) handling
  if (spec.type === VertexAttributeType.Half) {
    const Float16Ctor = options.useFloat16BufferAttribute
      ? getFloat16BufferAttributeCtor()
      : undefined;

    if (!isInterleaved) {
      const halfView = createAlignedTypedView(
        buf,
        spec.offset,
        numVertices * spec.components,
        VertexAttributeType.Half
      ) as Uint16Array;
      if (Float16Ctor) {
        return new Float16Ctor(halfView, spec.components, false);
      }
      return new THREE.Float32BufferAttribute(decodeHalfFloatArray(halfView), spec.components);
    }

    // Interleaved half-float: de-interleave and optionally decode to Float32
    if (Float16Ctor) {
      const halfData = deinterleaveRaw(buf, spec, numVertices, effectiveStride) as Uint16Array;
      return new Float16Ctor(halfData, spec.components, false);
    }
    const floats = deinterleaveToFloat32(buf, spec, numVertices, effectiveStride, false);
    return new THREE.Float32BufferAttribute(floats, spec.components);
  }

  // 4. Interleaved non-half attributes: use InterleavedBuffer when cleanly element-aligned
  if (isInterleaved) {
    const canShareInterleaved =
      spec.stride % elemBytes === 0 &&
      spec.offset % elemBytes === 0 &&
      buf.data.byteOffset % elemBytes === 0 &&
      buf.size % elemBytes === 0;

    if (canShareInterleaved) {
      const strideInElems = spec.stride / elemBytes;
      const offsetInElems = spec.offset / elemBytes;
      const cacheKey = `${spec.buffer}:${spec.type}:${strideInElems}`;
      let interleaved = interleavedCache.get(cacheKey);
      if (!interleaved) {
        const totalElems = buf.size / elemBytes;
        const typedView = createAlignedTypedView(buf, 0, totalElems, spec.type);
        interleaved = new THREE.InterleavedBuffer(typedView, strideInElems);
        interleavedCache.set(cacheKey, interleaved);
      }
      return new THREE.InterleavedBufferAttribute(
        interleaved,
        spec.components,
        offsetInElems,
        normalized
      );
    }

    // Fallback: de-interleave into a dedicated tightly-packed BufferAttribute
    const raw = deinterleaveRaw(buf, spec, numVertices, effectiveStride);
    return new THREE.BufferAttribute(raw, spec.components, normalized);
  }

  // 5. Tightly packed non-half attributes: zero-copy TypedArray view (when aligned)
  const typedView = createAlignedTypedView(
    buf,
    spec.offset,
    numVertices * spec.components,
    spec.type
  );
  return new THREE.BufferAttribute(typedView, spec.components, normalized);
}

function buildVertexDataSetAttributes(
  parsed: ParsedMeshFile,
  dataSet: ParsedVertexDataSet,
  options: Required<Pick<MCMLoaderOptions, 'flipUVY' | 'useFloat16BufferAttribute' | 'sanitizeSkinJoints'>>,
  customSemanticMap?: Record<number, string>
): Map<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute> {
  const attrs = new Map<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute>();
  const interleavedCache = new Map<string, THREE.InterleavedBuffer>();

  for (const spec of dataSet.vertexSpecs) {
    const buf = parsed.buffers[spec.buffer]!;
    const attrName = resolveAttributeName(spec.semantic, customSemanticMap);
    const attribute = buildVertexAttribute(buf, spec, dataSet.numVertices, options, interleavedCache);
    attrs.set(attrName, attribute);
  }

  return attrs;
}

function readIndexArray(buf: ParsedBuffer, offset: number, count: number, type: IndexType): Uint16Array | Uint32Array {
  const elemBytes = INDEX_TYPE_BYTE_SIZE[type];
  const absByteOffset = buf.data.byteOffset + offset;

  if (type === IndexType.UInt8) {
    // Promote uint8 indices to Uint16Array for universal Three.js/WebGL/raycasting compatibility
    const out = new Uint16Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = buf.data[offset + i]!;
    }
    return out;
  }

  if (type === IndexType.UInt16) {
    if (absByteOffset % 2 === 0) {
      return new Uint16Array(buf.data.buffer, absByteOffset, count);
    }
    const copy = new Uint8Array(count * 2);
    copy.set(buf.data.subarray(offset, offset + count * 2));
    return new Uint16Array(copy.buffer);
  }

  // IndexType.UInt32
  if (absByteOffset % 4 === 0) {
    return new Uint32Array(buf.data.buffer, absByteOffset, count);
  }
  const copy = new Uint8Array(count * 4);
  copy.set(buf.data.subarray(offset, offset + count * 4));
  return new Uint32Array(copy.buffer);
}

function expandTriangleStrip(indices: Uint16Array | Uint32Array): Uint16Array | Uint32Array {
  if (indices.length < 3) {
    return indices instanceof Uint32Array ? new Uint32Array(0) : new Uint16Array(0);
  }
  const out: number[] = [];
  for (let i = 0; i < indices.length - 2; i++) {
    const a = (i & 1) === 0 ? indices[i]! : indices[i + 1]!;
    const b = (i & 1) === 0 ? indices[i + 1]! : indices[i]!;
    const c = indices[i + 2]!;
    if (a !== b && b !== c && a !== c) {
      out.push(a, b, c);
    }
  }
  return indices instanceof Uint32Array ? new Uint32Array(out) : new Uint16Array(out);
}

function expandTriangleFan(indices: Uint16Array | Uint32Array): Uint16Array | Uint32Array {
  if (indices.length < 3) {
    return indices instanceof Uint32Array ? new Uint32Array(0) : new Uint16Array(0);
  }
  const out: number[] = [];
  const root = indices[0]!;
  for (let i = 1; i < indices.length - 1; i++) {
    const b = indices[i]!;
    const c = indices[i + 1]!;
    if (root !== b && b !== c && root !== c) {
      out.push(root, b, c);
    }
  }
  return indices instanceof Uint32Array ? new Uint32Array(out) : new Uint16Array(out);
}

function resolveMaterial(
  kind: 'mesh' | 'line' | 'points',
  materialName: string,
  submeshIndex: number,
  resolver: MaterialResolver | undefined,
  defaultCache: Map<string, THREE.Material>
): THREE.Material {
  if (typeof resolver === 'function') {
    return resolver(materialName, submeshIndex);
  }
  if (resolver && materialName in resolver) {
    return resolver[materialName]!;
  }

  const key = `${kind}:${materialName}`;
  let mat = defaultCache.get(key);
  if (!mat) {
    if (kind === 'line') {
      mat = new THREE.LineBasicMaterial({ name: materialName });
    } else if (kind === 'points') {
      mat = new THREE.PointsMaterial({ name: materialName, size: 0.05 });
    } else {
      mat = new THREE.MeshStandardMaterial({ name: materialName });
    }
    defaultCache.set(key, mat);
  }
  return mat;
}

/**
 * Build a Three.js `Group` containing all submeshes from a parsed `molecular-meshfile`.
 */
export function buildMeshGroup(parsed: ParsedMeshFile, options: MCMLoaderOptions = {}): THREE.Group {
  const resolvedOpts = {
    flipUVY: options.flipUVY ?? true,
    useFloat16BufferAttribute: options.useFloat16BufferAttribute ?? false,
    sanitizeSkinJoints: options.sanitizeSkinJoints ?? true,
  };

  // Pre-build each VertexDataSet's attribute map once so submeshes referencing the same
  // VertexDataSet share identical BufferAttribute / GPU VBO objects.
  const builtDataSets = parsed.vertexDataSets.map((vds) =>
    buildVertexDataSetAttributes(parsed, vds, resolvedOpts, options.semanticMap)
  );

  const boundingBox = new THREE.Box3(
    new THREE.Vector3(parsed.boundsMin[0], parsed.boundsMin[1], parsed.boundsMin[2]),
    new THREE.Vector3(parsed.boundsMax[0], parsed.boundsMax[1], parsed.boundsMax[2])
  );

  const group = new THREE.Group();
  group.userData = {
    boundingBox,
    meshFile: parsed,
  };

  const defaultMaterialCache = new Map<string, THREE.Material>();

  for (let i = 0; i < parsed.indexSpecs.length; i++) {
    const spec = parsed.indexSpecs[i]!;

    if (
      spec.mode === IndexMode.LineStripAdjacency ||
      spec.mode === IndexMode.TrianglesAdjacency ||
      spec.mode === IndexMode.TriangleStripAdjacency
    ) {
      throw new Error(
        `Unsupported molecular-meshfile draw mode (${spec.mode}): WebGL does not support geometry-shader adjacency primitives`
      );
    }

    const geometry = new THREE.BufferGeometry();
    const attrMap = builtDataSets[spec.vertexDataSet]!;
    for (const [name, attr] of attrMap.entries()) {
      geometry.setAttribute(name, attr);
    }

    const indexBuf = parsed.buffers[spec.buffer]!;
    let indices = readIndexArray(indexBuf, spec.offset, spec.count, spec.type);

    if (spec.mode === IndexMode.TriangleStrip) {
      indices = expandTriangleStrip(indices);
    } else if (spec.mode === IndexMode.TriangleFan) {
      indices = expandTriangleFan(indices);
    }

    geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    if (parsed.indexSpecs.length === 1) {
      geometry.boundingBox = boundingBox.clone();
    }

    let object: THREE.Object3D;
    if (spec.mode === IndexMode.Points) {
      const mat = resolveMaterial('points', spec.material, i, options.materials, defaultMaterialCache);
      object = new THREE.Points(geometry, mat);
    } else if (spec.mode === IndexMode.Lines) {
      const mat = resolveMaterial('line', spec.material, i, options.materials, defaultMaterialCache);
      object = new THREE.LineSegments(geometry, mat);
    } else if (spec.mode === IndexMode.LineStrip) {
      const mat = resolveMaterial('line', spec.material, i, options.materials, defaultMaterialCache);
      object = new THREE.Line(geometry, mat);
    } else {
      const mat = resolveMaterial('mesh', spec.material, i, options.materials, defaultMaterialCache);
      object = new THREE.Mesh(geometry, mat);
    }

    object.name = spec.material || `mesh_${i}`;
    object.userData = {
      materialName: spec.material,
      indexSpecIndex: i,
      vertexDataSet: spec.vertexDataSet,
      mode: spec.mode,
    };

    group.add(object);
  }

  return group;
}
