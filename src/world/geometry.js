// 汎用チューブ生成（幹・枝・倒木）
import * as THREE from 'three';

const P = new THREE.Vector3(), Pa = new THREE.Vector3(), Pb = new THREE.Vector3(), L = new THREE.Vector3();
const T = new THREE.Vector3(), Nn = new THREE.Vector3(), B = new THREE.Vector3(), D = new THREE.Vector3();
const prevN = new THREE.Vector3();

// pathFn(t, out) で中心線、radiusFn(t, theta) で半径を返す
export function tubeGeometry(pathFn, radiusFn, { lenSegs = 32, radSegs = 16, uRepeat = 1, vScale = 1 } = {}) {
  const positions = [], uvs = [], indices = [];
  let vAcc = 0;
  for (let i = 0; i <= lenSegs; i++) {
    const t = i / lenSegs;
    pathFn(t, P);
    pathFn(Math.min(1, t + 1e-3), Pb);
    pathFn(Math.max(0, t - 1e-3), Pa);
    T.subVectors(Pb, Pa).normalize();
    if (i === 0) {
      Nn.set(0, 1, 0);
      if (Math.abs(T.y) > 0.9) Nn.set(1, 0, 0);
    } else {
      Nn.copy(prevN);
    }
    Nn.addScaledVector(T, -Nn.dot(T)).normalize();
    prevN.copy(Nn);
    B.crossVectors(T, Nn);
    if (i > 0) vAcc += P.distanceTo(L);
    L.copy(P);
    for (let j = 0; j <= radSegs; j++) {
      const th = (j / radSegs) * Math.PI * 2;
      const r = radiusFn(t, th);
      D.copy(Nn).multiplyScalar(Math.cos(th)).addScaledVector(B, Math.sin(th));
      positions.push(P.x + D.x * r, P.y + D.y * r, P.z + D.z * r);
      uvs.push((j / radSegs) * uRepeat, vAcc * vScale);
    }
  }
  const row = radSegs + 1;
  for (let i = 0; i < lenSegs; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * row + j, b = a + row, c = b + 1, d = a + 1;
      indices.push(a, d, b, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // 継ぎ目の法線を平均化
  const n = geo.attributes.normal;
  for (let i = 0; i <= lenSegs; i++) {
    const a = i * row, b = i * row + radSegs;
    D.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, D.x, D.y, D.z);
    n.setXYZ(b, D.x, D.y, D.z);
  }
  return geo;
}
