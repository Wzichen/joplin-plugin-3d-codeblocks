import * as THREE from 'three';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'test', 'fixtures');
await fs.mkdir(outDir, { recursive: true });

const align4 = (value) => (value + 3) & ~3;

function typedBytes(array) {
  return Buffer.from(array.buffer, array.byteOffset, array.byteLength);
}

function createBinBuilder() {
  const chunks = [];
  let offset = 0;
  return {
    add(array) {
      const bytes = typedBytes(array);
      const padded = align4(bytes.length);
      const view = { buffer: 0, byteOffset: offset, byteLength: bytes.length };
      chunks.push(bytes, Buffer.alloc(padded - bytes.length));
      offset += padded;
      return view;
    },
    finish() {
      return Buffer.concat(chunks);
    },
  };
}

function accessor(componentType, count, type, extra = {}) {
  return { componentType, count, type, ...extra };
}

function bounds(array, stride) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < array.length; i += stride) {
    for (let c = 0; c < 3; c += 1) {
      min[c] = Math.min(min[c], array[i + c]);
      max[c] = Math.max(max[c], array[i + c]);
    }
  }
  return { min, max };
}

function addGeometry(builder, geometry) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const index = geometry.index;
  const positions = new Float32Array(position.array);
  const normals = normal ? new Float32Array(normal.array) : null;
  const uvs = uv ? new Float32Array(uv.array) : null;
  const indices = index ? new Uint32Array(index.array) : Uint32Array.from({ length: position.count }, (_, i) => i);

  const posView = builder.add(positions);
  posView.target = 34962;
  const bufferViews = [posView];
  const accessors = [];
  const posBounds = bounds(positions, 3);
  accessors.push(accessor(5126, position.count, 'VEC3', { bufferView: 0, min: posBounds.min, max: posBounds.max }));

  if (normals) {
    const view = builder.add(normals);
    view.target = 34962;
    const viewIndex = bufferViews.push(view) - 1;
    accessors.push(accessor(5126, normal.count, 'VEC3', { bufferView: viewIndex }));
  }
  if (uvs) {
    const view = builder.add(uvs);
    view.target = 34962;
    const viewIndex = bufferViews.push(view) - 1;
    accessors.push(accessor(5126, uv.count, 'VEC2', { bufferView: viewIndex }));
  }
  const indexView = builder.add(indices);
  indexView.target = 34963;
  const indexViewIndex = bufferViews.push(indexView) - 1;
  accessors.push(accessor(5125, indices.length, 'SCALAR', { bufferView: indexViewIndex }));

  return {
    bufferViews,
    accessors,
    primitive: {
      attributes: {
        POSITION: 0,
        ...(normals ? { NORMAL: 1 } : {}),
        ...(uvs ? { TEXCOORD_0: normals ? 2 : 1 } : {}),
      },
      indices: accessors.length - 1,
      material: 0,
      mode: 4,
    },
  };
}

function buildGlb(gltf, bin) {
  const jsonBuffer = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPadded = Buffer.alloc(align4(jsonBuffer.length), 0x20);
  jsonBuffer.copy(jsonPadded);
  const binPadded = Buffer.alloc(align4(bin.length), 0);
  bin.copy(binPadded);

  const total = 12 + 8 + jsonPadded.length + 8 + binPadded.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonPadded.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binPadded.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonPadded, binHeader, binPadded]);
}

function makeRibbonGlb() {
  const geometry = new THREE.TorusKnotGeometry(1.12, 0.34, 190, 26, 2, 3);
  const builder = createBinBuilder();
  const geo = addGeometry(builder, geometry);
  const bufferViews = [...geo.bufferViews];
  const accessors = [...geo.accessors];
  const primitive = geo.primitive;

  // One full turn in four 90-degree steps, so the loop is seamless.
  const times = new Float32Array([0, 1, 2, 3, 4]);
  const rotations = new Float32Array([
    0, 0, 0, 1,
    0, Math.SQRT1_2, 0, Math.SQRT1_2,
    0, 1, 0, 0,
    0, Math.SQRT1_2, 0, -Math.SQRT1_2,
    0, 0, 0, -1,
  ]);
  const timeView = builder.add(times);
  bufferViews.push(timeView);
  accessors.push(accessor(5126, times.length, 'SCALAR', { bufferView: bufferViews.length - 1, min: [0], max: [4] }));
  const timeAccessor = accessors.length - 1;
  const rotationView = builder.add(rotations);
  bufferViews.push(rotationView);
  accessors.push(accessor(5126, rotations.length / 4, 'VEC4', { bufferView: bufferViews.length - 1 }));
  const rotationAccessor = accessors.length - 1;

  const bin = builder.finish();
  const gltf = {
    asset: { version: '2.0', generator: '3D Codeblocks fixture generator' },
    scene: 0,
    scenes: [{ name: 'Ribbon', nodes: [0] }],
    nodes: [{ name: 'Ribbon', mesh: 0 }],
    meshes: [{ name: 'Ribbon', primitives: [primitive] }],
    materials: [{
      name: 'Ocean Metal',
      pbrMetallicRoughness: {
        baseColorFactor: [0.055, 0.48, 0.56, 1],
        metallicFactor: 0.82,
        roughnessFactor: 0.2,
      },
    }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
    animations: [{
      name: 'Turn slowly',
      samplers: [{ input: timeAccessor, output: rotationAccessor, interpolation: 'LINEAR' }],
      channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }],
    }],
  };
  return buildGlb(gltf, bin);
}

function makeCheckerPng(size = 96) {
  const png = new PNG({ width: size, height: size });
  const colors = [
    [79, 140, 255],
    [255, 196, 87],
    [32, 178, 170],
    [238, 111, 102],
  ];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cell = 16;
      const checker = (Math.floor(x / cell) + Math.floor(y / cell)) % 2;
      const accent = (Math.floor(x / (cell * 2)) + Math.floor(y / (cell * 2))) % colors.length;
      const color = checker ? colors[accent] : [244, 246, 250];
      const idx = (size * y + x) * 4;
      png.data[idx] = color[0];
      png.data[idx + 1] = color[1];
      png.data[idx + 2] = color[2];
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

function makeCubeGltf() {
  const geometry = new THREE.BoxGeometry(1.35, 1.35, 1.35);
  const builder = createBinBuilder();
  const geo = addGeometry(builder, geometry);
  const bin = builder.finish();
  const gltf = {
    asset: { version: '2.0', generator: '3D Codeblocks fixture generator' },
    scene: 0,
    scenes: [{ name: 'Checkered cube', nodes: [0] }],
    nodes: [{ name: 'Checkered cube', mesh: 0 }],
    meshes: [{ name: 'Cube', primitives: [geo.primitive] }],
    materials: [{
      name: 'Checker paper',
      pbrMetallicRoughness: {
        baseColorTexture: { index: 0 },
        metallicFactor: 0.12,
        roughnessFactor: 0.58,
      },
    }],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    images: [{ uri: 'checker.png' }],
    accessors: geo.accessors,
    bufferViews: geo.bufferViews,
    buffers: [{ uri: 'cube.bin', byteLength: bin.length }],
  };
  return { gltf, bin };
}

function triangleNormal(a, b, c) {
  const ab = new THREE.Vector3().subVectors(b, a);
  const ac = new THREE.Vector3().subVectors(c, a);
  return new THREE.Vector3().crossVectors(ab, ac).normalize();
}

function makeAsciiStl(geometry, name) {
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = nonIndexed.getAttribute('position');
  const lines = [`solid ${name}`];
  for (let i = 0; i < position.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(position, i);
    const b = new THREE.Vector3().fromBufferAttribute(position, i + 1);
    const c = new THREE.Vector3().fromBufferAttribute(position, i + 2);
    const normal = triangleNormal(a, b, c);
    lines.push(`  facet normal ${normal.x.toExponential(6)} ${normal.y.toExponential(6)} ${normal.z.toExponential(6)}`);
    lines.push('    outer loop');
    for (const point of [a, b, c]) lines.push(`      vertex ${point.x.toExponential(6)} ${point.y.toExponential(6)} ${point.z.toExponential(6)}`);
    lines.push('    endloop');
    lines.push('  endfacet');
  }
  lines.push(`endsolid ${name}`);
  return `${lines.join('\n')}\n`;
}

function makeBinaryStl(geometry) {
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = nonIndexed.getAttribute('position');
  const triangles = Math.floor(position.count / 3);
  const buffer = Buffer.alloc(84 + triangles * 50);
  buffer.write('3D Codeblocks binary STL fixture', 0, 'ascii');
  buffer.writeUInt32LE(triangles, 80);
  let offset = 84;
  for (let i = 0; i < triangles; i += 1) {
    const a = new THREE.Vector3().fromBufferAttribute(position, i * 3);
    const b = new THREE.Vector3().fromBufferAttribute(position, i * 3 + 1);
    const c = new THREE.Vector3().fromBufferAttribute(position, i * 3 + 2);
    const normal = triangleNormal(a, b, c);
    for (const value of [normal.x, normal.y, normal.z]) {
      buffer.writeFloatLE(value, offset);
      offset += 4;
    }
    for (const point of [a, b, c]) {
      for (const value of [point.x, point.y, point.z]) {
        buffer.writeFloatLE(value, offset);
        offset += 4;
      }
    }
    buffer.writeUInt16LE(0, offset);
    offset += 2;
  }
  return buffer;
}

const ribbon = makeRibbonGlb();
await fs.writeFile(path.join(outDir, 'ribbon.glb'), ribbon);

const cube = makeCubeGltf();
await fs.writeFile(path.join(outDir, 'cube.gltf'), JSON.stringify(cube.gltf, null, 2));
await fs.writeFile(path.join(outDir, 'cube.bin'), cube.bin);
await fs.writeFile(path.join(outDir, 'checker.png'), makeCheckerPng());

const broken = JSON.parse(JSON.stringify(cube.gltf));
broken.buffers[0].uri = 'missing.bin';
broken.images[0].uri = 'missing.png';
await fs.writeFile(path.join(outDir, 'broken.gltf'), JSON.stringify(broken, null, 2));

const gemGeometry = new THREE.IcosahedronGeometry(1.35, 0);
await fs.writeFile(path.join(outDir, 'gem.stl'), makeAsciiStl(gemGeometry, 'gem'));

const ringGeometry = new THREE.TorusGeometry(1.05, 0.34, 20, 56);
await fs.writeFile(path.join(outDir, 'ring.stl'), makeBinaryStl(ringGeometry));

// OBJ + MTL + texture (relative references resolved through Joplin attachment titles)
const boxGeometry = new THREE.BoxGeometry(1.3, 1.3, 1.3);
const objPos = boxGeometry.getAttribute('position');
const objUv = boxGeometry.getAttribute('uv');
const objNorm = boxGeometry.getAttribute('normal');
const objLines = ['# 3D Codeblocks OBJ fixture', 'mtllib painted.mtl', 'o PaintedBox', 'usemtl Painted'];
const objVert = (v) => `${v.x.toFixed(6)} ${v.y.toFixed(6)} ${v.z.toFixed(6)}`;
for (let i = 0; i < objPos.count; i += 1) {
  objLines.push(`v ${objVert(new THREE.Vector3().fromBufferAttribute(objPos, i))}`);
}
for (let i = 0; i < objUv.count; i += 1) {
  objLines.push(`vt ${objUv.getX(i).toFixed(6)} ${objUv.getY(i).toFixed(6)}`);
}
for (let i = 0; i < objNorm.count; i += 1) {
  objLines.push(`vn ${objVert(new THREE.Vector3().fromBufferAttribute(objNorm, i))}`);
}
for (let i = 0; i < boxGeometry.index.count; i += 3) {
  const face = [0, 1, 2].map((offset) => {
    const index = boxGeometry.index.getX(i + offset) + 1;
    return `${index}/${index}/${index}`;
  }).join(' ');
  objLines.push(`f ${face}`);
}
await fs.writeFile(path.join(outDir, 'painted.obj'), `${objLines.join('\n')}\n`);
await fs.writeFile(path.join(outDir, 'painted.mtl'), [
  '# 3D Codeblocks MTL fixture',
  'newmtl Painted',
  'Ka 0.2 0.2 0.2',
  'Kd 1.0 1.0 1.0',
  'Ks 0.3 0.3 0.3',
  'Ns 40.0',
  'map_Kd checker.png',
  '',
].join('\n'));

// ASCII PLY with faces and vertex colours
const plyGeo = new THREE.TetrahedronGeometry(1.2, 0).toNonIndexed();
const plyPos = plyGeo.getAttribute('position');
const plyLines = [
  'ply',
  'format ascii 1.0',
  'comment 3D Codeblocks ASCII PLY fixture',
  `element vertex ${plyPos.count}`,
  'property float x',
  'property float y',
  'property float z',
  'property uchar red',
  'property uchar green',
  'property uchar blue',
  `element face ${plyPos.count / 3}`,
  'property list uchar int vertex_indices',
  'end_header',
];
const plyColors = [[80, 160, 240], [240, 130, 90], [90, 210, 160], [240, 200, 90]];
for (let i = 0; i < plyPos.count; i += 1) {
  const c = plyColors[Math.floor(i / 3) % plyColors.length];
  plyLines.push(`${plyPos.getX(i).toFixed(6)} ${plyPos.getY(i).toFixed(6)} ${plyPos.getZ(i).toFixed(6)} ${c[0]} ${c[1]} ${c[2]}`);
}
for (let i = 0; i < plyPos.count; i += 3) plyLines.push(`3 ${i} ${i + 1} ${i + 2}`);
await fs.writeFile(path.join(outDir, 'colored.ply'), `${plyLines.join('\n')}\n`);

// Binary little-endian PLY
const header = `ply\nformat binary_little_endian 1.0\ncomment 3D Codeblocks binary PLY fixture\nelement vertex ${plyPos.count}\nproperty float x\nproperty float y\nproperty float z\nelement face ${plyPos.count / 3}\nproperty list uchar int vertex_indices\nend_header\n`;
const headerBytes = Buffer.from(header, 'ascii');
const vertexBytes = Buffer.alloc(plyPos.count * 12);
for (let i = 0; i < plyPos.count; i += 1) {
  vertexBytes.writeFloatLE(plyPos.getX(i), i * 12);
  vertexBytes.writeFloatLE(plyPos.getY(i), i * 12 + 4);
  vertexBytes.writeFloatLE(plyPos.getZ(i), i * 12 + 8);
}
const faceBytes = Buffer.alloc((plyPos.count / 3) * 13);
for (let f = 0; f < plyPos.count / 3; f += 1) {
  const o = f * 13;
  faceBytes.writeUInt8(3, o);
  for (let k = 0; k < 3; k += 1) faceBytes.writeInt32LE(f * 3 + k, o + 1 + k * 4);
}
await fs.writeFile(path.join(outDir, 'binary.ply'), Buffer.concat([headerBytes, vertexBytes, faceBytes]));

// PLY point cloud (no faces)
const cloudLines = ['ply', 'format ascii 1.0', 'comment 3D Codeblocks point cloud fixture', 'element vertex 64', 'property float x', 'property float y', 'property float z', 'end_header'];
for (let i = 0; i < 64; i += 1) {
  const a = i * 0.4;
  cloudLines.push(`${(Math.cos(a) * 1.1).toFixed(6)} ${((i / 63) * 2 - 1).toFixed(6)} ${(Math.sin(a) * 1.1).toFixed(6)}`);
}
await fs.writeFile(path.join(outDir, 'cloud.ply'), `${cloudLines.join('\n')}\n`);

// 3MF (ZIP package with core model XML)
const vertices = [];
const vAttr = plyGeo.getAttribute('position');
for (let i = 0; i < vAttr.count; i += 1) {
  vertices.push(`<vertex x="${vAttr.getX(i).toFixed(6)}" y="${vAttr.getY(i).toFixed(6)}" z="${vAttr.getZ(i).toFixed(6)}"/>`);
}
const triangles = [];
for (let i = 0; i < vAttr.count; i += 3) {
  triangles.push(`<triangle v1="${i}" v2="${i + 1}" v3="${i + 2}"/>`);
}
const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources><object id="1" type="model"><mesh><vertices>${vertices.join('')}</vertices><triangles>${triangles.join('')}</triangles></mesh></object></resources>
  <build><item objectid="1"/></build>
</model>`;
const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;
const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
const threeMfZip = zipSync({
  '[Content_Types].xml': strToU8(contentTypes),
  '_rels/.rels': strToU8(rels),
  '3D/3dmodel.model': strToU8(modelXml),
});
await fs.writeFile(path.join(outDir, 'pyramid.3mf'), threeMfZip);

const sizes = [];
for (const name of await fs.readdir(outDir)) {
  const stat = await fs.stat(path.join(outDir, name));
  sizes.push(`${name}: ${(stat.size / 1024).toFixed(1)} KiB`);
}
console.log(`Generated fixtures in ${path.relative(root, outDir)}\n${sizes.join('\n')}`);
