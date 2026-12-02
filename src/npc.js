// 池の真ん中の蓮の葉にいる、幼なじみのカエル
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { FrogModel } from './frog/model.js';

const TALKS = [
  ['幼なじみは顔を上げて、ケロケロ、と小さく鳴いた。', '『また北の光を見てたんでしょう。……知ってるよ。小さいころから、ずっとそうだったもん』'],
  ['ケロケロ。蓮の葉がかすかに揺れる。', '『海ってね、この池が千も万も集まったくらい大きいんだって。……こわくないの？』'],
  ['幼なじみは、しばらく黙って水面を見ていた。', '『引きとめたりしないよ。きみの目は、もうあっちを見てるから』'],
  ['ケロ、ケロ。少しだけ、いつもより高い声だった。', '『いつか、見てきた海の話を聞かせてね。わたしは、ここで待ってる』'],
  ['『……いってらっしゃい』'],
];

export class Npc {
  constructor(scene, gltf, { x, z, y, sfx }) {
    this.model = new FrogModel({ scene: cloneSkinned(gltf.scene) });
    this.model.root.scale.setScalar(1 / 6);
    // 主人公と見分けやすいよう、少し黄みがかった体色に
    this.model.skinned.material.color.set(0xfff0c0);
    this.pos = new THREE.Vector3(x, y + 0.015, z);
    this.model.root.position.copy(this.pos);
    this.yaw = Math.PI * 0.85;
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

  distanceTo(p) { return Math.hypot(p.x - this.pos.x, p.z - this.pos.z); }

  croak() {
    this.croakT = 0;
    this.sfx?.croak(1.25);
  }

  // 話しかけられた：こちらを向いて鳴き、心の声を返す
  talk() {
    this.croak();
    const lines = TALKS[Math.min(this.talkIndex, TALKS.length - 1)];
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
