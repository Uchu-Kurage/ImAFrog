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
