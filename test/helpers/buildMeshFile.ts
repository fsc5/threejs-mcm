import {
  BUFFER_ENTRY_SIZE,
  BufferType,
  HEADER_SIZE,
  INDEX_SPEC_SIZE,
  IndexMode,
  IndexType,
  MATERIAL_NAME_MAX_BYTES,
  MESH_FILE_MAGIC,
  MESH_FILE_VERSION,
  VERTEX_DATA_SET_SIZE,
  VERTEX_SPEC_SIZE,
  VertexAttributeType,
} from '../../src/constants';

export interface SyntheticBufferInput {
  type: BufferType;
  data: Uint8Array;
}

export interface SyntheticVertexSpecInput {
  semantic: number;
  type: VertexAttributeType;
  components: number;
  offset?: number;
  stride?: number;
  buffer: number;
  normalized?: boolean;
}

export interface SyntheticVertexDataSetInput {
  numVertices: number;
  vertexSpecs: SyntheticVertexSpecInput[];
}

export interface SyntheticIndexSpecInput {
  mode: IndexMode;
  type: IndexType;
  buffer: number;
  offset?: number;
  count: number;
  vertexDataSet: number;
  material?: string;
}

export interface SyntheticMeshFileInput {
  magic?: number;
  version?: number;
  boundsMin?: [number, number, number];
  boundsMax?: [number, number, number];
  buffers: SyntheticBufferInput[];
  vertexDataSets: SyntheticVertexDataSetInput[];
  indexSpecs: SyntheticIndexSpecInput[];
}

const textEncoder = new TextEncoder();

/**
 * Serialize a synthetic molecular-meshfile matching `MeshCompiler::Compile` byte layout.
 */
export function buildSyntheticMeshFile(input: SyntheticMeshFileInput): ArrayBuffer {
  const numBuffers = input.buffers.length;
  const numIndexSpecs = input.indexSpecs.length;
  const numVertexDataSets = input.vertexDataSets.length;

  const indexSpecsOffset = HEADER_SIZE + numBuffers * BUFFER_ENTRY_SIZE;
  const vertexDataSetsOffset = indexSpecsOffset + numIndexSpecs * INDEX_SPEC_SIZE;
  const vertexSpecsOffset = vertexDataSetsOffset + numVertexDataSets * VERTEX_DATA_SET_SIZE;

  let totalVertexSpecs = 0;
  for (const vds of input.vertexDataSets) {
    totalVertexSpecs += vds.vertexSpecs.length;
  }
  const headersEnd = vertexSpecsOffset + totalVertexSpecs * VERTEX_SPEC_SIZE;
  const buffersStart = headersEnd + (8 - (headersEnd & 7));

  const bufferOffsets: number[] = [];
  let cursor = buffersStart;
  for (const buf of input.buffers) {
    bufferOffsets.push(cursor);
    cursor += buf.data.byteLength;
    cursor += 8 - (buf.data.byteLength & 7);
  }

  const out = new ArrayBuffer(cursor);
  const view = new DataView(out);
  const bytes = new Uint8Array(out);

  // Header (56 bytes)
  view.setUint32(0, input.magic ?? MESH_FILE_MAGIC, true);
  view.setUint32(4, input.version ?? MESH_FILE_VERSION, true);
  view.setUint32(8, 0, true);
  view.setUint32(12, numBuffers, true);
  view.setUint32(16, numVertexDataSets, true);
  view.setUint32(20, numIndexSpecs, true);
  view.setUint32(24, vertexDataSetsOffset, true);
  view.setUint32(28, indexSpecsOffset, true);

  const bMin = input.boundsMin ?? [0, 0, 0];
  const bMax = input.boundsMax ?? [0, 0, 0];
  view.setFloat32(32, bMin[0], true);
  view.setFloat32(36, bMin[1], true);
  view.setFloat32(40, bMin[2], true);
  view.setFloat32(44, bMax[0], true);
  view.setFloat32(48, bMax[1], true);
  view.setFloat32(52, bMax[2], true);

  // Buffer specs (16 bytes each)
  for (let i = 0; i < numBuffers; i++) {
    const pos = HEADER_SIZE + i * BUFFER_ENTRY_SIZE;
    view.setUint32(pos, input.buffers[i]!.type, true);
    view.setUint32(pos + 4, bufferOffsets[i]!, true);
    view.setUint32(pos + 8, input.buffers[i]!.data.byteLength, true);
    view.setUint32(pos + 12, 0, true);
  }

  // Index specs (56 bytes each)
  for (let i = 0; i < numIndexSpecs; i++) {
    const spec = input.indexSpecs[i]!;
    const pos = indexSpecsOffset + i * INDEX_SPEC_SIZE;
    view.setUint32(pos, spec.mode, true);
    view.setUint32(pos + 4, spec.type, true);
    view.setUint32(pos + 8, spec.buffer, true);
    view.setUint32(pos + 12, spec.offset ?? 0, true);
    view.setUint32(pos + 16, spec.count, true);
    view.setUint32(pos + 20, spec.vertexDataSet, true);
    if (spec.material) {
      const encoded = textEncoder.encode(spec.material);
      bytes.set(encoded.subarray(0, MATERIAL_NAME_MAX_BYTES), pos + 24);
    }
  }

  // VertexDataSets (16 bytes each) & VertexAttributeInfos (28 bytes each)
  let currentSpecOffset = vertexSpecsOffset;
  for (let i = 0; i < numVertexDataSets; i++) {
    const vds = input.vertexDataSets[i]!;
    const pos = vertexDataSetsOffset + i * VERTEX_DATA_SET_SIZE;
    view.setUint32(pos, vds.vertexSpecs.length, true);
    view.setUint32(pos + 4, currentSpecOffset, true);
    view.setUint32(pos + 8, vds.numVertices, true);
    view.setUint32(pos + 12, 0, true);

    for (const spec of vds.vertexSpecs) {
      view.setUint32(currentSpecOffset, spec.semantic >>> 0, true);
      view.setInt32(currentSpecOffset + 4, spec.type, true);
      view.setInt32(currentSpecOffset + 8, spec.components, true);
      view.setInt32(currentSpecOffset + 12, spec.offset ?? 0, true);
      view.setInt32(currentSpecOffset + 16, spec.stride ?? 0, true);
      view.setInt32(currentSpecOffset + 20, spec.buffer, true);
      view.setUint8(currentSpecOffset + 24, spec.normalized === false ? 0 : 1);
      currentSpecOffset += VERTEX_SPEC_SIZE;
    }
  }

  // Raw buffer payloads
  for (let i = 0; i < numBuffers; i++) {
    bytes.set(input.buffers[i]!.data, bufferOffsets[i]!);
  }

  return out;
}

/** Simple IEEE 754 float32 -> binary16 encoder for constructing test fixtures. */
export function encodeHalfFloat(val: number): number {
  const f32 = new Float32Array([val]);
  const u32 = new Uint32Array(f32.buffer)[0]!;
  const sign = (u32 >>> 16) & 0x8000;
  const exp = ((u32 >>> 23) & 0xff) - 127 + 15;
  const frac = (u32 >>> 13) & 0x03ff;

  if (exp <= 0) {
    return sign;
  }
  if (exp >= 31) {
    return sign | 0x7c00;
  }
  return sign | (exp << 10) | frac;
}
