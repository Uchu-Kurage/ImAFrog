// 池の真ん中の蓮の葉にいる、幼なじみのカエル
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { FrogModel } from './frog/model.js';

// 調べたときの描写：見えるしぐさだけを、第三者の目線で短く（気持ちは説明しない）
const LOOKS = [
  ['ケロケロ、と小さく鳴いた。こちらを見ているようだ。'],
  ['北の岩のすきまのほうを、じっと見つめている。'],
  ['何か言いかけて、やめたようだ。'],
  ['喉をふくらませて、ケロ、と鳴いた。いつもより少しだけ高い声だ。'],
  ['いつもと同じ葉の上で、いつもと同じように座っている。'],
];

// 自動販売機のお釣りレバーの上のアマガエル
export const VM_LOOKS = [
  ['お釣りのレバーの上で、じっと動かない。機械の灯りに、小さな虫が寄ってくる。'],
  ['道のむこうで音がするたび、少しだけそちらへ顔を向ける。'],
  ['バスが停まると、いつもドアのあたりを見ている。'],
  ['ケロ、とひとつ鳴いた。返事なのかどうかは、わからない。'],
  ['レバーの上で、また目を細めた。'],
];

export class Npc {
  constructor(scene, gltf, { x, z, y, sfx, looks = LOOKS, yaw = Math.PI * 0.15, gazeYaw = Math.PI, tint = 0xfff0c0, pitch = 1.25 }) {
    this.looks = looks;
    this.gazeYaw = gazeYaw;
    this.pitch = pitch;
    this.model = new FrogModel({ scene: cloneSkinned(gltf.scene) });
    this.model.root.scale.setScalar(1 / 6);
    // 主人公と見分けやすいよう、少し黄みがかった体色に
    this.model.skinned.material.color.set(tint);
    this.pos = new THREE.Vector3(x, y + 0.015, z);
    this.model.root.position.copy(this.pos);
    this.yaw = yaw;
    this.homeYaw = this.yaw;
    scene.add(this.model.root);
    this.sfx = sfx;
    this.talkIndex = 0;
    this.croakT = -1;
    this.anim = {
      state: 'stick', wall: false, move: 0, speed: 0, crouch: 0, squash: 0, vel: new THREE.Vector3(),
      airT: 0, vy: 0, kick: 1, croak: 0, tongue: null, look: null,
    };
    this.head = new THREE.Vector3();
  }

  distanceTo(p) { return Math.hypot(p.x - this.pos.x, (p.y - this.pos.y) * 1.5, p.z - this.pos.z); }

  croak() {
    this.croakT = 0;
    this.sfx?.croak(this.pitch);
  }

  // 調べられた：こちらを向いて鳴き、様子の描写を返す（最後の一文はくり返し）
  talk() {
    this.croak();
    const lines = this.looks[Math.min(this.talkIndex, this.looks.length - 1)];
    this.talkIndex++;
    return lines;
  }

  update(dt, playerPos) {
    const d = this.distanceTo(playerPos);
    // 近くにいれば相手の方を向き、目で追う
    if (d < 1.6) {
      const want = Math.atan2(playerPos.x - this.pos.x, playerPos.z - this.pos.z);
      let diff = ((want - this.yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      this.yaw += diff * (1 - Math.exp(-dt * (this.croakT >= 0 ? 6 : 1.5)));
      this.anim.look = playerPos;
    } else {
      // ひとりのときは、ときどき北の光のほうを眺める
      this.gazeT = (this.gazeT ?? 4) - dt;
      if (this.gazeT <= 0) { this.gazing = !this.gazing; this.gazeT = this.gazing ? 4 + Math.random() * 4 : 6 + Math.random() * 8; }
      const want = this.gazing ? this.gazeYaw : this.homeYaw;
      let diff = ((want - this.yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      this.yaw += diff * (1 - Math.exp(-dt * 0.6));
      this.anim.look = null;
    }
    if (this.croakT >= 0) {
      this.croakT += dt / 1.1;
      if (this.croakT >= 1) this.croakT = -1;
    }
    this.anim.croak = Math.max(0, this.croakT);
    this.model.root.position.copy(this.pos);
    this.model.root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    this.model.update(dt, this.anim);
    this.head.copy(this.pos).add(new THREE.Vector3(0, 0.035, 0));
  }
}
