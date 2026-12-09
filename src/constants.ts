/** Magic number identifying a molecular-meshfile binary (`MeshFile::kMagic`). */
export const MESH_FILE_MAGIC = 0x8e8e54f1;

/** Supported molecular-meshfile format version (`MeshFile::kVersion`). */
export const MESH_FILE_VERSION = 1;

/** Byte sizes of the fixed C++ structs serialized in molecular-meshfile. */
export const HEADER_SIZE = 56;
export const BUFFER_ENTRY_SIZE = 16;
export const VERTEX_DATA_SET_SIZE = 16;
export const VERTEX_SPEC_SIZE = 28;
export const INDEX_SPEC_SIZE = 56;
export const MATERIAL_NAME_MAX_BYTES = 32;

/** `MeshFile::Buffer::Type` */
export enum BufferType {
  Vertex = 1,
  Index = 2,
}

/** `VertexAttributeInfo` semantic hash values (`molecular/util/BufferInfo.h`). */
export enum VertexSemantic {
  Unknown = 0,
  Position = 0xe7dccea2,
  Normal = 0x11c36e42,
  TextureCoords = 0x7dd0ace6,
  VertexPrt0 = 0xc03b4aec,
  VertexPrt1 = 0xa2739294,
  VertexPrt2 = 0x9d2051c8,
  SkinWeights = 0xfc228c1f,
  SkinJoints = 0xe2cf8e75,
}

/** `VertexAttributeInfo::Type` */
export enum VertexAttributeType {
  Float = 1,
  Int8 = 2,
  UInt8 = 3,
  Int16 = 4,
  UInt16 = 5,
  Int32 = 6,
  UInt32 = 7,
  Half = 8,
}

/** `IndexBufferInfo::Mode` */
export enum IndexMode {
  Points = 1,
  Triangles = 2,
  Lines = 3,
  TriangleFan = 4,
  TriangleStrip = 5,
  LineStrip = 6,
  LineStripAdjacency = 7,
  TrianglesAdjacency = 8,
  TriangleStripAdjacency = 9,
}

/** `IndexBufferInfo::Type` */
export enum IndexType {
  UInt8 = 1,
  UInt16 = 2,
  UInt32 = 3,
}

/** Byte size of a single scalar element for each `VertexAttributeType`. */
export const VERTEX_TYPE_BYTE_SIZE: Readonly<Record<VertexAttributeType, number>> = {
  [VertexAttributeType.Float]: 4,
  [VertexAttributeType.Int8]: 1,
  [VertexAttributeType.UInt8]: 1,
  [VertexAttributeType.Int16]: 2,
  [VertexAttributeType.UInt16]: 2,
  [VertexAttributeType.Int32]: 4,
  [VertexAttributeType.UInt32]: 4,
  [VertexAttributeType.Half]: 2,
};

/** Byte size of a single index element for each `IndexType`. */
export const INDEX_TYPE_BYTE_SIZE: Readonly<Record<IndexType, number>> = {
  [IndexType.UInt8]: 1,
  [IndexType.UInt16]: 2,
  [IndexType.UInt32]: 4,
};

/** Default mapping from molecular-meshfile semantic hashes to Three.js BufferGeometry attribute names. */
export const DEFAULT_SEMANTIC_MAP: Readonly<Record<number, string>> = {
  [VertexSemantic.Position]: 'position',
  [VertexSemantic.Normal]: 'normal',
  [VertexSemantic.TextureCoords]: 'uv',
  [VertexSemantic.VertexPrt0]: 'prt0',
  [VertexSemantic.VertexPrt1]: 'prt1',
  [VertexSemantic.VertexPrt2]: 'prt2',
  [VertexSemantic.SkinWeights]: 'skinWeight',
  [VertexSemantic.SkinJoints]: 'skinIndex',
};
