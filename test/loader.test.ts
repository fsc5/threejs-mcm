import { readFileSync } from 'fs';
import { resolve } from 'path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BufferType,
  IndexMode,
  IndexType,
  MCMLoader,
  VertexAttributeType,
  VertexSemantic,
} from '../src';
import { buildSyntheticMeshFile, encodeHalfFloat } from './helpers/buildMeshFile';

function loadFixtureBuffer(name: string): ArrayBuffer {
  const buf = readFileSync(resolve(__dirname, 'fixtures', name));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

describe('MCMLoader — Three.js r125 ground-truth fixture round-trip', () => {
  it('runs against Three.js r125', () => {
    expect(THREE.REVISION).toBe('125');
  });

  it('loads cube-multimat.mcm with accurate positions, half-float normals, flipped UVs, materials, and bounds', () => {
    const raw = loadFixtureBuffer('cube-multimat.mcm');
    const rawSnapshot = new Uint8Array(raw.slice(0));

    const loader = new MCMLoader();
    const group = loader.parse(raw);

    // Input ArrayBuffer must never be mutated (even with flipUVY: true)
    expect(new Uint8Array(raw)).toEqual(rawSnapshot);

    expect(group).toBeInstanceOf(THREE.Group);
    expect(group.children).toHaveLength(3);
    expect(group.children.map((c) => c.name)).toEqual(['top', 'sides', 'bottom']);

    const bbox = group.userData.boundingBox as THREE.Box3;
    expect(bbox).toBeInstanceOf(THREE.Box3);
    expect(bbox.min.toArray()).toEqual([-1, -1, -1]);
    expect(bbox.max.toArray()).toEqual([1, 1, 1]);

    // Check top face mesh (y = +1, normal = (0, 1, 0), 2 triangles)
    const topMesh = group.children[0] as THREE.Mesh;
    expect(topMesh).toBeInstanceOf(THREE.Mesh);
    expect((topMesh.material as THREE.MeshStandardMaterial).name).toBe('top');
    const topGeom = topMesh.geometry as THREE.BufferGeometry;
    expect(topGeom.getIndex()?.count).toBe(6);

    const topPos = topGeom.getAttribute('position') as THREE.BufferAttribute;
    const topNorm = topGeom.getAttribute('normal') as THREE.BufferAttribute;
    const topUv = topGeom.getAttribute('uv') as THREE.BufferAttribute;
    expect(topNorm.array).toBeInstanceOf(Float32Array);

    for (let i = 0; i < topPos.count; i++) {
      expect(topPos.getY(i)).toBeCloseTo(1, 5);
      expect(topNorm.getX(i)).toBeCloseTo(0, 3);
      expect(topNorm.getY(i)).toBeCloseTo(1, 3);
      expect(topNorm.getZ(i)).toBeCloseTo(0, 3);
      expect(topUv.getX(i)).toBeGreaterThanOrEqual(0);
      expect(topUv.getX(i)).toBeLessThanOrEqual(1);
      expect(topUv.getY(i)).toBeGreaterThanOrEqual(0);
      expect(topUv.getY(i)).toBeLessThanOrEqual(1);
    }

    // Verify flipUVY: true vs flipUVY: false are exact complements (v1 + v2 === 1)
    const unflippedGroup = new MCMLoader(undefined, { flipUVY: false }).parse(raw);
    const unflippedUv = ((unflippedGroup.children[0] as THREE.Mesh).geometry as THREE.BufferGeometry).getAttribute(
      'uv'
    ) as THREE.BufferAttribute;
    for (let i = 0; i < topUv.count; i++) {
      expect(topUv.getX(i)).toBeCloseTo(unflippedUv.getX(i), 6);
      expect(topUv.getY(i) + unflippedUv.getY(i)).toBeCloseTo(1.0, 6);
    }
  });

  it('decodes torus.mcm half-float normals to match torus-f32-normals.mcm within float16 precision', () => {
    const loader = new MCMLoader();
    const halfGroup = loader.parse(loadFixtureBuffer('torus.mcm'));
    const f32Group = loader.parse(loadFixtureBuffer('torus-f32-normals.mcm'));

    const halfGeom = (halfGroup.children[0] as THREE.Mesh).geometry as THREE.BufferGeometry;
    const f32Geom = (f32Group.children[0] as THREE.Mesh).geometry as THREE.BufferGeometry;

    // Single-submesh file also populates geometry.boundingBox directly
    expect(halfGeom.boundingBox).not.toBeNull();
    expect(halfGeom.boundingBox!.max.x).toBeCloseTo(1.38, 4);

    const halfNorm = halfGeom.getAttribute('normal') as THREE.BufferAttribute;
    const f32Norm = f32Geom.getAttribute('normal') as THREE.BufferAttribute;
    expect(halfNorm.count).toBe(f32Norm.count);

    for (let i = 0; i < halfNorm.count; i++) {
      const nx = halfNorm.getX(i);
      const ny = halfNorm.getY(i);
      const nz = halfNorm.getZ(i);
      expect(nx).toBeCloseTo(f32Norm.getX(i), 2);
      expect(ny).toBeCloseTo(f32Norm.getY(i), 2);
      expect(nz).toBeCloseTo(f32Norm.getZ(i), 2);
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1.0, 2);
    }
  });

  it('handles torus-no-uv.mcm without uv attribute and cube-prt.mcm with prt0/1/2 attributes', () => {
    const loader = new MCMLoader();

    const noUvGroup = loader.parse(loadFixtureBuffer('torus-no-uv.mcm'));
    const noUvGeom = (noUvGroup.children[0] as THREE.Mesh).geometry as THREE.BufferGeometry;
    expect(noUvGeom.getAttribute('position')).toBeDefined();
    expect(noUvGeom.getAttribute('normal')).toBeDefined();
    expect(noUvGeom.getAttribute('uv')).toBeUndefined();

    const prtGroup = loader.parse(loadFixtureBuffer('cube-prt.mcm'));
    const prtGeom = (prtGroup.children[0] as THREE.Mesh).geometry as THREE.BufferGeometry;
    for (const name of ['prt0', 'prt1', 'prt2']) {
      const attr = prtGeom.getAttribute(name) as THREE.BufferAttribute;
      expect(attr).toBeDefined();
      expect(attr.itemSize).toBe(3);
      expect(attr.array).toBeInstanceOf(Float32Array);
      for (let i = 0; i < attr.array.length; i++) {
        expect(Number.isFinite(attr.array[i]!)).toBe(true);
      }
    }
  });

  it('supports material maps, resolver callbacks, and Uint8Array subviews with non-zero byteOffset', () => {
    const raw = loadFixtureBuffer('pedestal-crystal.mcm');
    // Wrap inside a larger ArrayBuffer at a non-zero offset (offset = 7)
    const padded = new Uint8Array(raw.byteLength + 16);
    padded.set(new Uint8Array(raw), 7);
    const subview = padded.subarray(7, 7 + raw.byteLength);

    const customStone = new THREE.MeshBasicMaterial({ name: 'custom_stone', color: 0xff0000 });
    const loader = new MCMLoader().setMaterials({ stone_base: customStone });
    const group = loader.parse(subview);

    expect((group.children[0] as THREE.Mesh).material).toBe(customStone);
    expect(((group.children[1] as THREE.Mesh).material as THREE.MeshStandardMaterial).name).toBe('gold_trim');

    const seen: Array<[string, number]> = [];
    const cbGroup = new MCMLoader(undefined, {
      materials: (name, idx) => {
        seen.push([name, idx]);
        return new THREE.MeshLambertMaterial({ name: `resolved_${name}` });
      },
    }).parse(raw);

    expect(seen).toEqual([
      ['stone_base', 0],
      ['gold_trim', 1],
      ['crystal_gem', 2],
    ]);
    expect(((cbGroup.children[2] as THREE.Mesh).material as THREE.Material).name).toBe(
      'resolved_crystal_gem'
    );
  });
});

describe('MCMLoader — synthetic feature coverage', () => {
  it('shares InterleavedBuffer across aligned interleaved float32 attributes and handles mixed-type interleaving', () => {
    // Interleaved layout: 3 floats pos (12B) + 2 floats uv (8B) = stride 20 bytes
    const alignedVerts = new Float32Array([
      0, 0, 0, 0.1, 0.2,
      1, 0, 0, 0.3, 0.4,
      0, 1, 0, 0.5, 0.6,
    ]);
    const binAligned = buildSyntheticMeshFile({
      buffers: [
        { type: BufferType.Index, data: new Uint8Array(new Uint16Array([0, 1, 2]).buffer) },
        { type: BufferType.Vertex, data: new Uint8Array(alignedVerts.buffer) },
      ],
      vertexDataSets: [
        {
          numVertices: 3,
          vertexSpecs: [
            { semantic: VertexSemantic.Position, type: VertexAttributeType.Float, components: 3, offset: 0, stride: 20, buffer: 1 },
            { semantic: VertexSemantic.TextureCoords, type: VertexAttributeType.Float, components: 2, offset: 12, stride: 20, buffer: 1 },
          ],
        },
      ],
      indexSpecs: [
        { mode: IndexMode.Triangles, type: IndexType.UInt16, buffer: 0, count: 3, vertexDataSet: 0 },
      ],
    });

    const g1 = new MCMLoader(undefined, { flipUVY: false }).parse(binAligned);
    const geom1 = (g1.children[0] as THREE.Mesh).geometry as THREE.BufferGeometry;
    const pos1 = geom1.getAttribute('position') as THREE.InterleavedBufferAttribute;
    const uv1 = geom1.getAttribute('uv') as THREE.InterleavedBufferAttribute;

    expect(pos1).toBeInstanceOf(THREE.InterleavedBufferAttribute);
    expect(uv1).toBeInstanceOf(THREE.InterleavedBufferAttribute);
    expect(pos1.data).toBe(uv1.data); // Shared single InterleavedBuffer!
    expect(uv1.getX(2)).toBeCloseTo(0.5, 5);
    expect(uv1.getY(2)).toBeCloseTo(0.6, 5);

    // Mixed-type interleaved layout: 3 floats pos (12B) + 3 half-floats normal (6B) = stride 18 bytes (not divisible by 4!)
    const mixedBuf = new ArrayBuffer(3 * 18);
    const mv = new DataView(mixedBuf);
    const halfOne = encodeHalfFloat(1.0);
    const halfZero = encodeHalfFloat(0.0);
    for (let i = 0; i < 3; i++) {
      const base = i * 18;
      mv.setFloat32(base + 0, i, true);
      mv.setFloat32(base + 4, i * 2, true);
      mv.setFloat32(base + 8, i * 3, true);
      mv.setUint16(base + 12, halfZero, true);
      mv.setUint16(base + 14, halfOne, true);
      mv.setUint16(base + 16, halfZero, true);
    }
    const binMixed = buildSyntheticMeshFile({
      buffers: [
        { type: BufferType.Index, data: new Uint8Array(new Uint8Array([0, 1, 2]).buffer) },
        { type: BufferType.Vertex, data: new Uint8Array(mixedBuf) },
      ],
      vertexDataSets: [
        {
          numVertices: 3,
          vertexSpecs: [
            { semantic: VertexSemantic.Position, type: VertexAttributeType.Float, components: 3, offset: 0, stride: 18, buffer: 1 },
            { semantic: VertexSemantic.Normal, type: VertexAttributeType.Half, components: 3, offset: 12, stride: 18, buffer: 1 },
          ],
        },
      ],
      indexSpecs: [
        { mode: IndexMode.Triangles, type: IndexType.UInt8, buffer: 0, count: 3, vertexDataSet: 0 },
      ],
    });

    const g2 = new MCMLoader().parse(binMixed);
    const geom2 = (g2.children[0] as THREE.Mesh).geometry as THREE.BufferGeometry;
    const pos2 = geom2.getAttribute('position') as THREE.BufferAttribute;
    const norm2 = geom2.getAttribute('normal') as THREE.BufferAttribute;
    const idx2 = geom2.getIndex()!;

    // kUInt8 index promoted to Uint16Array
    expect(idx2.array).toBeInstanceOf(Uint16Array);
    expect(Array.from(idx2.array)).toEqual([0, 1, 2]);
    expect([pos2.getX(2), pos2.getY(2), pos2.getZ(2)]).toEqual([2, 4, 6]);
    expect([norm2.getX(1), norm2.getY(1), norm2.getZ(1)]).toEqual([0, 1, 0]);
  });

  it('expands kTriangleStrip and kTriangleFan, maps Lines/LineStrip/Points, and rejects Adjacency modes', () => {
    const verts = new Float32Array([
      0, 0, 0,
      1, 0, 0,
      0, 1, 0,
      1, 1, 0,
    ]);
    // Put strip [0,1,2,3] at byte offset 0 and fan [0,1,3,2] at byte offset 8 in one uint16 index buffer
    const idxData = new Uint16Array([0, 1, 2, 3, 0, 1, 3, 2, 0, 1, 2, 3]);
    const bin = buildSyntheticMeshFile({
      buffers: [
        { type: BufferType.Index, data: new Uint8Array(idxData.buffer) },
        { type: BufferType.Vertex, data: new Uint8Array(verts.buffer) },
      ],
      vertexDataSets: [
        {
          numVertices: 4,
          vertexSpecs: [
            { semantic: VertexSemantic.Position, type: VertexAttributeType.Float, components: 3, buffer: 1 },
          ],
        },
      ],
      indexSpecs: [
        { mode: IndexMode.TriangleStrip, type: IndexType.UInt16, buffer: 0, offset: 0, count: 4, vertexDataSet: 0, material: 'strip' },
        { mode: IndexMode.TriangleFan, type: IndexType.UInt16, buffer: 0, offset: 8, count: 4, vertexDataSet: 0, material: 'fan' },
        { mode: IndexMode.Lines, type: IndexType.UInt16, buffer: 0, offset: 16, count: 4, vertexDataSet: 0, material: 'lines' },
        { mode: IndexMode.LineStrip, type: IndexType.UInt16, buffer: 0, offset: 16, count: 4, vertexDataSet: 0, material: 'linestrip' },
        { mode: IndexMode.Points, type: IndexType.UInt16, buffer: 0, offset: 16, count: 4, vertexDataSet: 0, material: 'pts' },
      ],
    });

    const group = new MCMLoader().parse(bin);
    expect(group.children).toHaveLength(5);

    const stripMesh = group.children[0] as THREE.Mesh;
    const fanMesh = group.children[1] as THREE.Mesh;
    const lineSegs = group.children[2] as THREE.LineSegments;
    const lineStrip = group.children[3] as THREE.Line;
    const points = group.children[4] as THREE.Points;

    expect(stripMesh).toBeInstanceOf(THREE.Mesh);
    expect(fanMesh).toBeInstanceOf(THREE.Mesh);
    expect(lineSegs).toBeInstanceOf(THREE.LineSegments);
    expect(lineStrip).toBeInstanceOf(THREE.Line);
    expect(points).toBeInstanceOf(THREE.Points);

    // Strip [0, 1, 2, 3] -> tri0=(0,1,2), tri1=(2,1,3) (alternating winding!)
    expect(Array.from((stripMesh.geometry as THREE.BufferGeometry).getIndex()!.array)).toEqual([
      0, 1, 2, 2, 1, 3,
    ]);
    // Fan [0, 1, 3, 2] -> tri0=(0,1,3), tri1=(0,3,2)
    expect(Array.from((fanMesh.geometry as THREE.BufferGeometry).getIndex()!.array)).toEqual([
      0, 1, 3, 0, 3, 2,
    ]);

    // Submeshes referencing the same VertexDataSet share identical BufferAttribute instances
    expect((stripMesh.geometry as THREE.BufferGeometry).getAttribute('position')).toBe(
      (fanMesh.geometry as THREE.BufferGeometry).getAttribute('position')
    );

    // Adjacency primitives must throw
    const adjBin = buildSyntheticMeshFile({
      buffers: [
        { type: BufferType.Index, data: new Uint8Array(new Uint16Array([0, 1, 2, 3, 0, 1]).buffer) },
        { type: BufferType.Vertex, data: new Uint8Array(verts.buffer) },
      ],
      vertexDataSets: [
        {
          numVertices: 4,
          vertexSpecs: [
            { semantic: VertexSemantic.Position, type: VertexAttributeType.Float, components: 3, buffer: 1 },
          ],
        },
      ],
      indexSpecs: [
        { mode: IndexMode.TrianglesAdjacency, type: IndexType.UInt16, buffer: 0, count: 6, vertexDataSet: 0 },
      ],
    });
    expect(() => new MCMLoader().parse(adjBin)).toThrow(/adjacency/i);
  });

  it('sanitizes kSkinJoints (-1 -> 0, normalized=false) and supports custom semanticMap', () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const joints = new Int32Array([
      2, -1, -1, -1,
      0, 5, -1, -1,
      1, 2, 3, 4,
    ]);
    const weights = new Uint16Array([
      encodeHalfFloat(1), encodeHalfFloat(0), encodeHalfFloat(0), encodeHalfFloat(0),
      encodeHalfFloat(0.5), encodeHalfFloat(0.5), encodeHalfFloat(0), encodeHalfFloat(0),
      encodeHalfFloat(0.25), encodeHalfFloat(0.25), encodeHalfFloat(0.25), encodeHalfFloat(0.25),
    ]);
    const customHash = 0xdeadbeef;
    const customVals = new Float32Array([10, 20, 30]);

    const bin = buildSyntheticMeshFile({
      buffers: [
        { type: BufferType.Index, data: new Uint8Array(new Uint16Array([0, 1, 2]).buffer) },
        { type: BufferType.Vertex, data: new Uint8Array(positions.buffer) },
        { type: BufferType.Vertex, data: new Uint8Array(joints.buffer) },
        { type: BufferType.Vertex, data: new Uint8Array(weights.buffer) },
        { type: BufferType.Vertex, data: new Uint8Array(customVals.buffer) },
      ],
      vertexDataSets: [
        {
          numVertices: 3,
          vertexSpecs: [
            { semantic: VertexSemantic.Position, type: VertexAttributeType.Float, components: 3, buffer: 1 },
            { semantic: VertexSemantic.SkinJoints, type: VertexAttributeType.Int32, components: 4, buffer: 2, normalized: true },
            { semantic: VertexSemantic.SkinWeights, type: VertexAttributeType.Half, components: 4, buffer: 3, normalized: true },
            { semantic: customHash, type: VertexAttributeType.Float, components: 1, buffer: 4 },
          ],
        },
      ],
      indexSpecs: [
        { mode: IndexMode.Triangles, type: IndexType.UInt16, buffer: 0, count: 3, vertexDataSet: 0 },
      ],
    });

    const group = new MCMLoader(undefined, {
      semanticMap: { [customHash]: 'myCustomAttr' },
    }).parse(bin);
    const geom = (group.children[0] as THREE.Mesh).geometry as THREE.BufferGeometry;

    const skinIndex = geom.getAttribute('skinIndex') as THREE.BufferAttribute;
    expect(skinIndex.normalized).toBe(false);
    expect(skinIndex.array).toBeInstanceOf(Uint16Array);
    expect(Array.from(skinIndex.array)).toEqual([2, 0, 0, 0, 0, 5, 0, 0, 1, 2, 3, 4]);

    const skinWeight = geom.getAttribute('skinWeight') as THREE.BufferAttribute;
    expect(skinWeight.normalized).toBe(false);
    expect(skinWeight.getX(0)).toBeCloseTo(1, 3);
    expect(skinWeight.getX(1)).toBeCloseTo(0.5, 3);
    expect(skinWeight.getY(1)).toBeCloseTo(0.5, 3);

    const customAttr = geom.getAttribute('myCustomAttr') as THREE.BufferAttribute;
    expect(Array.from(customAttr.array)).toEqual([10, 20, 30]);

    // Without custom semanticMap, unknown hash falls back to attr_<hex>
    const fallbackGroup = new MCMLoader().parse(bin);
    const fallbackGeom = (fallbackGroup.children[0] as THREE.Mesh).geometry as THREE.BufferGeometry;
    expect(fallbackGeom.getAttribute('attr_deadbeef')).toBeDefined();
  });
});
