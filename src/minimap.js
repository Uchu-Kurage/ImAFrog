// ミニマップ：池と岸の地形を下絵に、木・岩・睡蓮・倒木と、カエルと虫の位置を描く
import { heightAt, WATER_Y } from './world/terrain.js';

// 表示する半径（m）はマップごとに渡す。池は世界の端（20m）がほぼ収まる大きさ

export function createMinimap(canvas, { trees = [], rocks = [], pads = [], log = null, range = 22, tower = null, shore = 0.25, deep = 2.2, road = null, city = false } = {}) {
  const RANGE = range;
  const ctx = canvas.getContext('2d');
  const S = canvas.width;
  const scale = S / (RANGE * 2);
  const X = (x) => (x + RANGE) * scale;
  const Y = (z) => (RANGE - z) * scale; // 画面の上が北（-Z）

  // --- 下絵：地形と水 ---
  const base = document.createElement('canvas');
  base.width = base.height = S;
  const b = base.getContext('2d');
  const step = 3;
  for (let py = 0; py < S; py += step) {
    for (let px = 0; px < S; px += step) {
      const x = (px / scale) - RANGE, z = RANGE - (py / scale);
      const h = heightAt(x, z);
      const r = Math.hypot(x, z);
      let c;
      if (city) {
        c = Math.abs(z) < 1.5 ? [44, 46, 52] : Math.abs(z) < 3 ? [92, 90, 96] : [24, 24, 28]; // 車道・歩道・建物
      } else if (road !== null && z < road) {
        c = [70, 72, 74]; // 車道
      } else if (road !== null && z < 0.85 && Math.abs(x) < 7) {
        c = [176, 172, 162]; // 歩道
      } else if (road !== null) {
        c = [96, 122, 54];
      } else if (h < WATER_Y - 0.03) {
        const d = Math.min(1, (WATER_Y - h) / deep);
        c = mix([127, 174, 148], [38, 84, 66], d); // 浅い水色 → 深い緑
      } else if (h < shore) {
        c = [119, 113, 63]; // 岸の泥
      } else {
        const t = Math.min(1, h / 6);
        c = mix([96, 122, 54], [56, 88, 40], t); // 草 → 森の緑
        if (r > RANGE * 0.68) c = mix(c, [44, 74, 36], Math.min(1, (r - RANGE * 0.68) / (RANGE * 0.27))); // 尾根は濃い森色
      }
      b.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      b.fillRect(px, py, step, step);
    }
  }
  // 岩
  for (const p of rocks) {
    b.fillStyle = '#8d8d82';
    b.beginPath(); b.arc(X(p.x), Y(p.z), Math.max(2, p.r * scale), 0, 7); b.fill();
  }
  // 倒木
  if (log) {
    b.strokeStyle = '#7a6248';
    b.lineCap = 'round';
    b.lineWidth = Math.max(2, 0.84 * scale);
    b.beginPath(); b.moveTo(X(log.p0.x), Y(log.p0.z)); b.lineTo(X(log.p1.x), Y(log.p1.z)); b.stroke();
  }
  // 睡蓮の葉
  for (const p of pads) {
    b.fillStyle = 'rgba(140,190,110,0.85)';
    b.beginPath(); b.arc(X(p.x), Y(p.z), Math.max(1.5, p.r * scale), 0, 7); b.fill();
  }
  // 鉄塔
  if (tower) {
    b.fillStyle = '#3f4247';
    const tx = X(tower.x), ty = Y(tower.z);
    b.beginPath(); b.moveTo(tx, ty - 6); b.lineTo(tx - 5, ty + 5); b.lineTo(tx + 5, ty + 5); b.closePath(); b.fill();
  }
  // 木：樹冠の丸＋幹
  for (const t of trees) {
    b.fillStyle = 'rgba(38,74,32,0.55)';
    b.beginPath(); b.arc(X(t.x), Y(t.z), Math.max(3, t.r * (RANGE < 10 ? 1.2 : 2.4) * scale), 0, 7); b.fill();
    b.fillStyle = '#5d4a33';
    b.beginPath(); b.arc(X(t.x), Y(t.z), Math.max(1.2, t.r * 0.5 * scale), 0, 7); b.fill();
  }

  function mix(a, c, t) { return [0, 1, 2].map((i) => Math.round(a[i] + (c[i] - a[i]) * t)); }

  return {
    update(frogPos, frogFwd, flies) {
      ctx.clearRect(0, 0, S, S);
      ctx.drawImage(base, 0, 0);
      // 虫：小さな金の点
      if (flies) {
        for (const f of flies) {
          if (!f.alive) continue;
          ctx.fillStyle = 'rgba(255,210,90,0.35)';
          ctx.beginPath(); ctx.arc(X(f.pos.x), Y(f.pos.z), 5, 0, 7); ctx.fill();
          ctx.fillStyle = '#ffd75e';
          ctx.beginPath(); ctx.arc(X(f.pos.x), Y(f.pos.z), 2.2, 0, 7); ctx.fill();
        }
      }
      // カエル：向きのある矢印
      const cx = X(frogPos.x), cy = Y(frogPos.z);
      const ang = Math.atan2(-frogFwd.z, frogFwd.x);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      ctx.fillStyle = '#b8e986';
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(8, 0); ctx.lineTo(-5.5, -5); ctx.lineTo(-3, 0); ctx.lineTo(-5.5, 5);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(cx, cy, 10.5, 0, 7); ctx.stroke();
    },
  };
}
