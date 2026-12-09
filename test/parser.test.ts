import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import {
  BufferType,
  IndexMode,
  IndexType,
  parseMeshFile,
  VertexAttributeType,
  VertexSemantic,
} from '../src';
import { buildSyntheticMeshFile } from './helpers/buildMeshFile';

function loadFixtureBuffer(name: string): ArrayBuffer {
  const buf = readFileSync(resolve(__dirname, 'fixtures', name));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

describe('parseMeshFile — official molecularmeshcompiler fixtures', () => {
  it('parses cube-multimat.mcm with 3 materials, half-float normals, UVs, and exact bounds', () => {
    const parsed = parseMeshFile(loadFixtureBuffer('cube-multimat.mcm'));

    expect(parsed.version).toBe(1);
    expect(parsed.boundsMin).toEqual([-1, -1, -1]);
    expect(parsed.boundsMax).toEqual([1, 1, 1]);
    expect(parsed.indexSpecs).toHaveLength(3);
    expect(parsed.vertexDataSets).toHaveLength(3);

    const materials = parsed.indexSpecs.map((s) => s.material);
    expect(materials).toEqual(['top', 'sides', 'bottom']);

    for (const spec of parsed.indexSpecs) {
      expect(spec.mode).toBe(IndexMode.Triangles);
      expect(spec.type).toBe(IndexType.UInt32);
    }
    const totalIndices = parsed.indexSpecs.reduce((sum, s) => sum + s.count, 0);
    expect(totalIndices).toBe(36); // 12 triangles

    for (const vds of parsed.vertexDataSets) {
      const bySemantic = new Map(vds.vertexSpecs.map((s) => [s.semantic, s]));
      expect(bySemantic.get(VertexSemantic.Position)?.type).toBe(VertexAttributeType.Float);
      expect(bySemantic.get(VertexSemantic.Normal)?.type).toBe(VertexAttributeType.Half);
      expect(bySemantic.get(VertexSemantic.TextureCoords)?.type).toBe(VertexAttributeType.Float);
    }
  });

  it('distinguishes torus.mcm (half normals), torus-f32-normals.mcm (float normals), and torus-no-uv.mcm', () => {
    const torusHalf = parseMeshFile(loadFixtureBuffer('torus.mcm'));
    const torusF32 = parseMeshFile(loadFixtureBuffer('torus-f32-normals.mcm'));
    const torusNoUv = parseMeshFile(loadFixtureBuffer('torus-no-uv.mcm'));

    expect(torusHalf.boundsMin[0]).toBeCloseTo(-1.38, 4);
    expect(torusHalf.boundsMin[1]).toBeCloseTo(-0.38, 4);
    expect(torusHalf.boundsMax[0]).toBeCloseTo(1.38, 4);
    expect(torusHalf.boundsMax[1]).toBeCloseTo(0.38, 4);
    expect(torusHalf.indexSpecs[0]?.material).toBe('torus_surface');

    const halfSpecs = new Map(torusHalf.vertexDataSets[0]!.vertexSpecs.map((s) => [s.semantic, s]));
    const f32Specs = new Map(torusF32.vertexDataSets[0]!.vertexSpecs.map((s) => [s.semantic, s]));
    const noUvSpecs = new Map(torusNoUv.vertexDataSets[0]!.vertexSpecs.map((s) => [s.semantic, s]));

    expect(halfSpecs.get(VertexSemantic.Normal)?.type).toBe(VertexAttributeType.Half);
    expect(f32Specs.get(VertexSemantic.Normal)?.type).toBe(VertexAttributeType.Float);
    expect(noUvSpecs.has(VertexSemantic.TextureCoords)).toBe(false);
  });

  it('parses cube-prt.mcm with Precomputed Radiance Transfer SH attributes (kHalf)', () => {
    const parsed = parseMeshFile(loadFixtureBuffer('cube-prt.mcm'));
    const specs = new Map(parsed.vertexDataSets[0]!.vertexSpecs.map((s) => [s.semantic, s]));

    for (const sem of [VertexSemantic.VertexPrt0, VertexSemantic.VertexPrt1, VertexSemantic.VertexPrt2]) {
      const spec = specs.get(sem);
      expect(spec).toBeDefined();
      expect(spec?.type).toBe(VertexAttributeType.Half);
      expect(spec?.components).toBe(3);
    }
  });

  it('parses pedestal-crystal.mcm with 3 distinct material submeshes', () => {
    const parsed = parseMeshFile(loadFixtureBuffer('pedestal-crystal.mcm'));
    expect(parsed.indexSpecs.map((s) => s.material)).toEqual([
      'stone_base',
      'gold_trim',
      'crystal_gem',
    ]);
  });
});

describe('parseMeshFile — validation & error handling', () => {
  it('rejects files smaller than the 56-byte header', () => {
    expect(() => parseMeshFile(new ArrayBuffer(12))).toThrow(/too small/i);
  });

  it('rejects files with an invalid magic number', () => {
    const bad = buildSyntheticMeshFile({
      magic: 0xdeadbeef,
      buffers: [],
      vertexDataSets: [],
      indexSpecs: [],
    });
    expect(() => parseMeshFile(bad)).toThrow(/bad magic/i);
  });

  it('rejects unsupported format versions', () => {
    const bad = buildSyntheticMeshFile({
      version: 99,
      buffers: [],
      vertexDataSets: [],
      indexSpecs: [],
    });
    expect(() => parseMeshFile(bad)).toThrow(/Unsupported molecular-meshfile version 99/);
  });

  it('rejects truncated buffer payloads', () => {
    const valid = buildSyntheticMeshFile({
      buffers: [
        { type: BufferType.Index, data: new Uint8Array(new Uint16Array([0, 1, 2]).buffer) },
        {
          type: BufferType.Vertex,
          data: new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer),
        },
      ],
      vertexDataSets: [
        {
          numVertices: 3,
          vertexSpecs: [
            { semantic: VertexSemantic.Position, type: VertexAttributeType.Float, components: 3, buffer: 1 },
          ],
        },
      ],
      indexSpecs: [
        { mode: IndexMode.Triangles, type: IndexType.UInt16, buffer: 0, count: 3, vertexDataSet: 0 },
      ],
    });

    const truncated = valid.slice(0, valid.byteLength - 16);
    expect(() => parseMeshFile(truncated)).toThrow(/exceeds file size/i);
  });

  it('handles full 32-byte non-null-terminated material names safely', () => {
    const name32 = '0123456789abcdef0123456789ABCDEF';
    expect(name32.length).toBe(32);
    const bin = buildSyntheticMeshFile({
      buffers: [
        { type: BufferType.Index, data: new Uint8Array(new Uint16Array([0, 1, 2]).buffer) },
        {
          type: BufferType.Vertex,
          data: new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer),
        },
      ],
      vertexDataSets: [
        {
          numVertices: 3,
          vertexSpecs: [
            { semantic: VertexSemantic.Position, type: VertexAttributeType.Float, components: 3, buffer: 1 },
          ],
        },
      ],
      indexSpecs: [
        {
          mode: IndexMode.Triangles,
          type: IndexType.UInt16,
          buffer: 0,
          count: 3,
          vertexDataSet: 0,
          material: name32,
        },
      ],
    });

    const parsed = parseMeshFile(bin);
    expect(parsed.indexSpecs[0]?.material).toBe(name32);
  });
});
