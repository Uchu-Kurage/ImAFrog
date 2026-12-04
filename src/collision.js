// 全ての地形・岩・木などを1つのBVHにまとめた当たり判定
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _ray = new THREE.Ray();

export class Collider {
  constructor(meshes) {
    const geos = [];
    const m = new THREE.Matrix4();
    for (const mesh of meshes) {
      mesh.updateWorldMatrix(true, false);
      const add = (matrix) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', mesh.geometry.attributes.position.clone());
        if (mesh.geometry.index) g.setIndex(mesh.geometry.index.clone());
        else g.setIndex([...Array(g.attributes.position.count).keys()]);
        g.applyMatrix4(matrix);
        geos.push(g);
      };
      if (mesh.isInstancedMesh) {
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, m);
          add(m.premultiply(mesh.matrixWorld));
        }
      } else {
        add(mesh.matrixWorld);
      }
    }
    this.geometry = mergeGeometries(geos);
    this.geometry.computeVertexNormals();
    this.bvh = new MeshBVH(this.geometry, { maxLeafSize: 8, maxDepth: 64 });
    this._target = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  }

  // 最近点。maxDist より遠ければ null
  closest(p, maxDist) {
    return this.bvh.closestPointToPoint(p, this._target, 0, maxDist);
  }

  // 最初の交差。hit.normal はレイの来た側を向いた補間法線
  raycast(origin, dir, far) {
    _ray.origin.copy(origin);
    _ray.direction.copy(dir);
    return this.bvh.raycastFirst(_ray, THREE.DoubleSide, 0, far);
  }

  faceNormal(faceIndex, out) {
    const idx = this.geometry.index.array, pos = this.geometry.attributes.position;
    const a = new THREE.Vector3().fromBufferAttribute(pos, idx[faceIndex * 3]);
    const b = new THREE.Vector3().fromBufferAttribute(pos, idx[faceIndex * 3 + 1]);
    const c = new THREE.Vector3().fromBufferAttribute(pos, idx[faceIndex * 3 + 2]);
    return out.subVectors(c, b).cross(a.sub(b)).normalize();
  }
}

// 動く物（バスなど）の当たり判定：自分の座標系で作った BVH を、毎フレームの姿勢で使う
export class MovingPart {
  constructor(meshes) {
    this.col = new Collider(meshes);
    this.matrix = new THREE.Matrix4();
    this.inv = new THREE.Matrix4();
    this.prev = new THREE.Matrix4();
    this.delta = new THREE.Matrix4(); // 前のフレームからの動き
    this.deltaQ = new THREE.Quaternion();
  }

  setMatrix(m) {
    this.prev.copy(this.matrix);
    this.matrix.copy(m);
    this.inv.copy(m).invert();
    this.delta.copy(this.prev).invert().premultiply(this.matrix);
    this.deltaQ.setFromRotationMatrix(this.delta);
  }
}

const _lp = new THREE.Vector3(), _lo = new THREE.Vector3(), _ld = new THREE.Vector3();
const _nm = new THREE.Matrix3();

// 動かない世界と、動く物をまとめて引く。最後に当たった相手を lastPart に覚える（null = 動かない世界）
export class WorldCollider {
  constructor(stat) {
    this.stat = stat;
    this.parts = [];
    this.lastPart = null;
  }

  add(part) { this.parts.push(part); return part; }

  closest(p, maxDist) {
    let best = this.stat.closest(p, maxDist), bestPart = null;
    for (const part of this.parts) {
      _lp.copy(p).applyMatrix4(part.inv);
      const r = part.col.closest(_lp, best ? best.distance : maxDist);
      if (r && (!best || r.distance < best.distance)) {
        r.point.applyMatrix4(part.matrix);
        best = r; bestPart = part;
      }
    }
    if (best) this.lastPart = bestPart;
    return best;
  }

  raycast(origin, dir, far) {
    let best = this.stat.raycast(origin, dir, far), bestPart = null;
    for (const part of this.parts) {
      _lo.copy(origin).applyMatrix4(part.inv);
      _ld.copy(dir).transformDirection(part.inv);
      _ray.origin.copy(_lo);
      _ray.direction.copy(_ld);
      const h = part.col.bvh.raycastFirst(_ray, THREE.DoubleSide, 0, far);
      if (h && (!best || h.distance < best.distance)) {
        h.point.applyMatrix4(part.matrix);
        if (h.normal) h.normal.applyMatrix3(_nm.getNormalMatrix(part.matrix)).normalize();
        best = h; bestPart = part;
      }
    }
    if (best) this.lastPart = bestPart;
    return best;
  }

  faceNormal(faceIndex, out) {
    const part = this.lastPart;
    if (!part) return this.stat.faceNormal(faceIndex, out);
    return part.col.faceNormal(faceIndex, out).transformDirection(part.matrix);
  }
}
