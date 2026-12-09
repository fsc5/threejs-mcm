import {
  BUFFER_ENTRY_SIZE,
  BufferType,
  HEADER_SIZE,
  INDEX_SPEC_SIZE,
  INDEX_TYPE_BYTE_SIZE,
  IndexMode,
  IndexType,
  MATERIAL_NAME_MAX_BYTES,
  MESH_FILE_MAGIC,
  MESH_FILE_VERSION,
  VERTEX_DATA_SET_SIZE,
  VERTEX_SPEC_SIZE,
  VERTEX_TYPE_BYTE_SIZE,
  VertexAttributeType,
} from './constants';

export interface ParsedBuffer {
  type: BufferType;
  offset: number;
  size: number;
  reserved: number;
  /** Zero-copy byte view over the raw buffer slice in the source ArrayBuffer. */
  data: Uint8Array;
}

export interface ParsedVertexSpec {
  semantic: number;
  type: VertexAttributeType;
  components: number;
  offset: number;
  stride: number;
  buffer: number;
  normalized: boolean;
}

export interface ParsedVertexDataSet {
  numVertices: number;
  vertexSpecsOffset: number;
  reserved: number;
  vertexSpecs: ParsedVertexSpec[];
}

export interface ParsedIndexSpec {
  mode: IndexMode;
  type: IndexType;
  buffer: number;
  offset: number;
  count: number;
  vertexDataSet: number;
  material: string;
}

export interface ParsedMeshFile {
  version: number;
  reserved: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  buffers: ParsedBuffer[];
  vertexDataSets: ParsedVertexDataSet[];
  indexSpecs: ParsedIndexSpec[];
}

const textDecoder = new TextDecoder('utf-8');

function assertRange(offset: number, length: number, totalBytes: number, label: string): void {
  if (offset < 0 || length < 0 || offset + length > totalBytes) {
    throw new Error(
      `Invalid molecular-meshfile: ${label} range [${offset}, ${offset + length}) exceeds file size (${totalBytes} bytes)`
    );
  }
}

function readNullTerminatedString(bytes: Uint8Array, offset: number, maxLength: number): string {
  let end = offset;
  const limit = offset + maxLength;
  while (end < limit && bytes[end] !== 0) {
    end++;
  }
  return textDecoder.decode(bytes.subarray(offset, end));
}

function isValidVertexType(value: number): value is VertexAttributeType {
  return value >= VertexAttributeType.Float && value <= VertexAttributeType.Half;
}

function isValidIndexType(value: number): value is IndexType {
  return value >= IndexType.UInt8 && value <= IndexType.UInt32;
}

function isValidIndexMode(value: number): value is IndexMode {
  return value >= IndexMode.Points && value <= IndexMode.TriangleStripAdjacency;
}

/**
 * Parse a raw molecular-meshfile (.mcm / .mmf) ArrayBuffer into structured metadata
 * and zero-copy buffer views. Validates magic number, version, and all internal byte ranges.
 */
export function parseMeshFile(buffer: ArrayBuffer): ParsedMeshFile {
  const totalBytes = buffer.byteLength;
  if (totalBytes < HEADER_SIZE) {
    throw new Error(
      `Invalid molecular-meshfile: file too small (${totalBytes} bytes, expected at least ${HEADER_SIZE})`
    );
  }

  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const magic = view.getUint32(0, true);
  if (magic !== MESH_FILE_MAGIC) {
    throw new Error(
      `Invalid molecular-meshfile: bad magic 0x${magic.toString(16).padStart(8, '0')} (expected 0x${MESH_FILE_MAGIC.toString(16)})`
    );
  }

  const version = view.getUint32(4, true);
  if (version !== MESH_FILE_VERSION) {
    throw new Error(
      `Unsupported molecular-meshfile version ${version} (expected ${MESH_FILE_VERSION})`
    );
  }

  const reserved = view.getUint32(8, true);
  const numBuffers = view.getUint32(12, true);
  const numVertexDataSets = view.getUint32(16, true);
  const numIndexSpecs = view.getUint32(20, true);
  const vertexDataSetsOffset = view.getUint32(24, true);
  const indexSpecsOffset = view.getUint32(28, true);

  const boundsMin: [number, number, number] = [
    view.getFloat32(32, true),
    view.getFloat32(36, true),
    view.getFloat32(40, true),
  ];
  const boundsMax: [number, number, number] = [
    view.getFloat32(44, true),
    view.getFloat32(48, true),
    view.getFloat32(52, true),
  ];

  // Parse MeshFile::Buffer[] immediately following header
  assertRange(HEADER_SIZE, numBuffers * BUFFER_ENTRY_SIZE, totalBytes, 'buffer table');
  const buffers: ParsedBuffer[] = [];
  for (let i = 0; i < numBuffers; i++) {
    const pos = HEADER_SIZE + i * BUFFER_ENTRY_SIZE;
    const type = view.getUint32(pos, true);
    if (type !== BufferType.Vertex && type !== BufferType.Index) {
      throw new Error(`Invalid molecular-meshfile: unknown buffer[${i}] type ${type}`);
    }
    const offset = view.getUint32(pos + 4, true);
    const size = view.getUint32(pos + 8, true);
    const bufReserved = view.getUint32(pos + 12, true);

    assertRange(offset, size, totalBytes, `buffer[${i}] data`);
    buffers.push({
      type,
      offset,
      size,
      reserved: bufReserved,
      data: new Uint8Array(buffer, offset, size),
    });
  }

  // Parse MeshFile::VertexDataSet[] and nested VertexAttributeInfo[]
  assertRange(
    vertexDataSetsOffset,
    numVertexDataSets * VERTEX_DATA_SET_SIZE,
    totalBytes,
    'vertex data sets table'
  );
  const vertexDataSets: ParsedVertexDataSet[] = [];
  for (let i = 0; i < numVertexDataSets; i++) {
    const pos = vertexDataSetsOffset + i * VERTEX_DATA_SET_SIZE;
    const numVertexSpecs = view.getUint32(pos, true);
    const vertexSpecsOffset = view.getUint32(pos + 4, true);
    const numVertices = view.getUint32(pos + 8, true);
    const vdsReserved = view.getUint32(pos + 12, true);

    assertRange(
      vertexSpecsOffset,
      numVertexSpecs * VERTEX_SPEC_SIZE,
      totalBytes,
      `vertexDataSet[${i}] vertex specs`
    );

    const vertexSpecs: ParsedVertexSpec[] = [];
    for (let s = 0; s < numVertexSpecs; s++) {
      const sPos = vertexSpecsOffset + s * VERTEX_SPEC_SIZE;
      const semantic = view.getUint32(sPos, true);
      const type = view.getInt32(sPos + 4, true);
      const components = view.getInt32(sPos + 8, true);
      const offset = view.getInt32(sPos + 12, true);
      const stride = view.getInt32(sPos + 16, true);
      const bufIdx = view.getInt32(sPos + 20, true);
      const normalized = view.getUint8(sPos + 24) !== 0;

      if (!isValidVertexType(type)) {
        throw new Error(
          `Invalid molecular-meshfile: vertexDataSet[${i}].spec[${s}] has unknown type ${type}`
        );
      }
      if (components < 1 || components > 4) {
        throw new Error(
          `Invalid molecular-meshfile: vertexDataSet[${i}].spec[${s}] has invalid components ${components}`
        );
      }
      if (offset < 0 || stride < 0) {
        throw new Error(
          `Invalid molecular-meshfile: vertexDataSet[${i}].spec[${s}] has negative offset/stride`
        );
      }
      if (bufIdx < 0 || bufIdx >= numBuffers) {
        throw new Error(
          `Invalid molecular-meshfile: vertexDataSet[${i}].spec[${s}] references out-of-range buffer ${bufIdx}`
        );
      }

      const targetBuf = buffers[bufIdx]!;
      const elemBytes = VERTEX_TYPE_BYTE_SIZE[type];
      const itemBytes = components * elemBytes;
      const effectiveStride = stride === 0 ? itemBytes : stride;
      if (numVertices > 0) {
        const requiredBytes = offset + (numVertices - 1) * effectiveStride + itemBytes;
        if (requiredBytes > targetBuf.size) {
          throw new Error(
            `Invalid molecular-meshfile: vertexDataSet[${i}].spec[${s}] needs ${requiredBytes} bytes in buffer[${bufIdx}] (${targetBuf.size} bytes)`
          );
        }
      }

      vertexSpecs.push({
        semantic,
        type,
        components,
        offset,
        stride,
        buffer: bufIdx,
        normalized,
      });
    }

    vertexDataSets.push({
      numVertices,
      vertexSpecsOffset,
      reserved: vdsReserved,
      vertexSpecs,
    });
  }

  // Parse IndexBufferInfo[]
  assertRange(indexSpecsOffset, numIndexSpecs * INDEX_SPEC_SIZE, totalBytes, 'index specs table');
  const indexSpecs: ParsedIndexSpec[] = [];
  for (let i = 0; i < numIndexSpecs; i++) {
    const pos = indexSpecsOffset + i * INDEX_SPEC_SIZE;
    const mode = view.getUint32(pos, true);
    const type = view.getUint32(pos + 4, true);
    const bufIdx = view.getUint32(pos + 8, true);
    const offset = view.getUint32(pos + 12, true);
    const count = view.getUint32(pos + 16, true);
    const vertexDataSet = view.getUint32(pos + 20, true);
    const material = readNullTerminatedString(bytes, pos + 24, MATERIAL_NAME_MAX_BYTES);

    if (!isValidIndexMode(mode)) {
      throw new Error(`Invalid molecular-meshfile: indexSpec[${i}] has unknown mode ${mode}`);
    }
    if (!isValidIndexType(type)) {
      throw new Error(`Invalid molecular-meshfile: indexSpec[${i}] has unknown type ${type}`);
    }
    if (bufIdx >= numBuffers) {
      throw new Error(
        `Invalid molecular-meshfile: indexSpec[${i}] references out-of-range buffer ${bufIdx}`
      );
    }
    if (vertexDataSet >= numVertexDataSets) {
      throw new Error(
        `Invalid molecular-meshfile: indexSpec[${i}] references out-of-range vertexDataSet ${vertexDataSet}`
      );
    }

    const targetBuf = buffers[bufIdx]!;
    const requiredBytes = offset + count * INDEX_TYPE_BYTE_SIZE[type];
    if (requiredBytes > targetBuf.size) {
      throw new Error(
        `Invalid molecular-meshfile: indexSpec[${i}] needs ${requiredBytes} bytes in buffer[${bufIdx}] (${targetBuf.size} bytes)`
      );
    }

    indexSpecs.push({
      mode,
      type,
      buffer: bufIdx,
      offset,
      count,
      vertexDataSet,
      material,
    });
  }

  return {
    version,
    reserved,
    boundsMin,
    boundsMax,
    buffers,
    vertexDataSets,
    indexSpecs,
  };
}
