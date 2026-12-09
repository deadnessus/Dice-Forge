(() => {
      'use strict';

      // ============================================================
      // 1. STATE & CONSTANTS
      // ============================================================
      const DIE_TYPES = [4, 6, 8, 10, 12, 20];
      const MAX_DICE = 12;

      const THEMES = {
        obsidian: { name: 'Obsidiana & Ouro', base: '#141821', accent: '#252c3d', ink: '#f2c96d', edge: 0xe5b95c, metal: 0.45, rough: 0.24 },
        ruby:     { name: 'Rubi Arcano',      base: '#5c0e1e', accent: '#8c1730', ink: '#fde6b0', edge: 0xf6c46a, metal: 0.35, rough: 0.22 },
        sapphire: { name: 'Safira Astral',    base: '#10254a', accent: '#1d4485', ink: '#e2f1ff', edge: 0x93c5fd, metal: 0.40, rough: 0.20 },
        emerald:  { name: 'Esmeralda da Forja', base: '#0c3b2e', accent: '#16654e', ink: '#f7d683', edge: 0x6ee7b7, metal: 0.35, rough: 0.24 },
        ivory:    { name: 'Marfim Antigo',    base: '#efe6d0', accent: '#dfd0ae', ink: '#221a12', edge: 0x8a6d3b, metal: 0.12, rough: 0.35 }
      };

      const CAMERA_PRESETS = [
        { name: 'Mesa Clássica', pos: [0, 8.8, 7.6], look: [0, 0, 0.3] },
        { name: 'Vista Aérea',   pos: [0, 12.2, 1.4], look: [0, 0, 0] },
        { name: 'Cinematográfica', pos: [5.4, 5.2, 7.4], look: [0, 0.2, 0] }
      ];

      const state = {
        pool: { 4: 0, 6: 0, 8: 0, 10: 0, 12: 0, 20: 1 },
        modifier: 0,
        mode: 'normal', // 'normal' | 'adv' | 'dis' | 'dropLow'
        theme: 'obsidian',
        cameraIdx: 0,
        soundEnabled: true,
        dc: 10,
        rolling: false,
        waitingServer: false, // Mesa dos Amigos: esperando o servidor sortear os dados
        locked: false,        // Mesa dos Amigos: série de atributos trava a bancada (só o botão Rolar funciona)
        history: [],
        empiricalCounts: {},
        empiricalTotal: 0,
        sessionRolls: 0,
        sessionSumActual: 0,
        sessionSumExpected: 0,
        sessionSumVar: 0,
        currentDist: null // { min, max, pmf: Map<val, prob>, ev, sd, median }
      };

      // ============================================================
      // 2. WEB AUDIO SYNTHESIZER (No external audio files)
      // ============================================================
      let audioCtx = null;

      function ensureAudio() {
        if (!state.soundEnabled) return null;
        if (!audioCtx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) audioCtx = new AC();
        }
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        return audioCtx;
      }

      function playDiceBounce(intensity = 0.6, isWood = false) {
        const ctx = ensureAudio();
        if (!ctx) return;
        const now = ctx.currentTime;
        const vol = Math.min(0.28, Math.max(0.03, intensity * 0.22));

        // Short filtered noise burst for felt/wood impact
        const bufLen = Math.floor(ctx.sampleRate * 0.045);
        const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < bufLen; i++) {
          data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufLen * 0.28));
        }
        const noise = ctx.createBufferSource();
        noise.buffer = buf;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = isWood ? 620 + Math.random() * 280 : 280 + Math.random() * 220;
        filter.Q.value = isWood ? 3.5 : 1.6;

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(vol, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        noise.start(now);

        // Subtle resonant resin click
        const osc = ctx.createOscillator();
        const og = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime((isWood ? 460 : 880) + Math.random() * 340, now);
        osc.frequency.exponentialRampToValueAtTime(140, now + 0.035);
        og.gain.setValueAtTime(vol * 0.45, now);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
        osc.connect(og);
        og.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.04);
      }

      function playCritSound(isNat20) {
        const ctx = ensureAudio();
        if (!ctx) return;
        const now = ctx.currentTime;
        const notes = isNat20 ? [523.25, 659.25, 783.99, 1046.5] : [196.0, 185.0, 146.83];
        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = isNat20 ? 'triangle' : 'sawtooth';
          const t = now + idx * (isNat20 ? 0.075 : 0.11);
          osc.frequency.setValueAtTime(freq, t);
          g.gain.setValueAtTime(0.001, t);
          g.gain.linearRampToValueAtTime(isNat20 ? 0.12 : 0.08, t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0008, t + (isNat20 ? 0.55 : 0.45));
          osc.connect(g);
          g.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.6);
        });
      }

      // ============================================================
      // 3. EXACT PROBABILITY ENGINE
      // ============================================================
      function getPoolArray() {
        const arr = [];
        for (const s of DIE_TYPES) {
          for (let i = 0; i < state.pool[s]; i++) arr.push(s);
        }
        return arr;
      }

      function getTotalDiceCount() {
        return DIE_TYPES.reduce((acc, s) => acc + state.pool[s], 0);
      }

      function convolvePMF(pmfA, pmfB) {
        const res = new Map();
        for (const [va, pa] of pmfA.entries()) {
          for (const [vb, pb] of pmfB.entries()) {
            const sum = va + vb;
            res.set(sum, (res.get(sum) || 0) + pa * pb);
          }
        }
        return res;
      }

      function singleDiePMF(sides) {
        const m = new Map();
        const p = 1 / sides;
        for (let i = 1; i <= sides; i++) m.set(i, p);
        return m;
      }

      function computeBasePoolPMF(diceList) {
        if (diceList.length === 0) return new Map([[0, 1]]);
        let pmf = singleDiePMF(diceList[0]);
        for (let i = 1; i < diceList.length; i++) {
          pmf = convolvePMF(pmf, singleDiePMF(diceList[i]));
        }
        return pmf;
      }

      function computeDropLowestPMF(diceList) {
        if (diceList.length <= 1) return computeBasePoolPMF(diceList);
        // Exact DP by conditioning on minimum value m = 1..min(sides)
        const maxMin = Math.min(...diceList);
        // If total states small, exact enumeration or DP:
        // Exact DP over (sum, currentMin) -> probability!
        // State key: `${sum},${minVal}` — super fast even for 12d20!
        let dp = new Map();
        for (let v = 1; v <= diceList[0]; v++) {
          dp.set(`${v},${v}`, 1 / diceList[0]);
        }
        for (let i = 1; i < diceList.length; i++) {
          const sides = diceList[i];
          const p = 1 / sides;
          const next = new Map();
          for (const [key, prob] of dp.entries()) {
            const comma = key.indexOf(',');
            const sum = parseInt(key.slice(0, comma), 10);
            const curMin = parseInt(key.slice(comma + 1), 10);
            for (let v = 1; v <= sides; v++) {
              const ns = sum + v;
              const nm = v < curMin ? v : curMin;
              const nk = `${ns},${nm}`;
              next.set(nk, (next.get(nk) || 0) + prob * p);
            }
          }
          dp = next;
        }
        const out = new Map();
        for (const [key, prob] of dp.entries()) {
          const comma = key.indexOf(',');
          const sum = parseInt(key.slice(0, comma), 10);
          const curMin = parseInt(key.slice(comma + 1), 10);
          const finalVal = sum - curMin;
          out.set(finalVal, (out.get(finalVal) || 0) + prob);
        }
        return out;
      }

      function computeDistribution() {
        const diceList = getPoolArray();
        let rawPMF;
        if (state.mode === 'dropLow' && diceList.length >= 2) {
          rawPMF = computeDropLowestPMF(diceList);
        } else {
          const base = computeBasePoolPMF(diceList);
          if (state.mode === 'adv' || state.mode === 'dis') {
            const vals = Array.from(base.keys()).sort((a, b) => a - b);
            const cdf = new Map();
            let cum = 0;
            for (const v of vals) {
              cum += base.get(v);
              cdf.set(v, cum);
            }
            rawPMF = new Map();
            let prevF = 0;
            for (const v of vals) {
              const F = cdf.get(v);
              let p;
              if (state.mode === 'adv') {
                p = F * F - prevF * prevF;
              } else {
                const sPrev = 1 - prevF;
                const sCur = 1 - F;
                p = sPrev * sPrev - sCur * sCur;
              }
              rawPMF.set(v, Math.max(0, p));
              prevF = F;
            }
          } else {
            rawPMF = base;
          }
        }

        // Apply modifier
        const pmf = new Map();
        let min = Infinity, max = -Infinity, ev = 0;
        for (const [v, p] of rawPMF.entries()) {
          const shifted = v + state.modifier;
          pmf.set(shifted, p);
          if (shifted < min) min = shifted;
          if (shifted > max) max = shifted;
          ev += shifted * p;
        }

        let variance = 0;
        for (const [v, p] of pmf.entries()) {
          variance += p * (v - ev) * (v - ev);
        }
        const sd = Math.sqrt(Math.max(0, variance));

        // Median
        const sortedVals = Array.from(pmf.keys()).sort((a, b) => a - b);
        let acc = 0, median = ev;
        for (const v of sortedVals) {
          acc += pmf.get(v);
          if (acc >= 0.5) { median = v; break; }
        }

        return { min, max, pmf, ev, sd, variance, median };
      }

      function sampleOnceFromPool() {
        const diceList = getPoolArray();
        const rollSet = () => diceList.map(s => Math.floor(Math.random() * s) + 1);
        if (state.mode === 'adv' || state.mode === 'dis') {
          const r1 = rollSet();
          const r2 = rollSet();
          const s1 = r1.reduce((a, b) => a + b, 0);
          const s2 = r2.reduce((a, b) => a + b, 0);
          const pickFirst = state.mode === 'adv' ? s1 >= s2 : s1 <= s2;
          return (pickFirst ? s1 : s2) + state.modifier;
        } else if (state.mode === 'dropLow' && diceList.length >= 2) {
          const r = rollSet();
          const minV = Math.min(...r);
          return r.reduce((a, b) => a + b, 0) - minV + state.modifier;
        } else {
          const r = rollSet();
          return r.reduce((a, b) => a + b, 0) + state.modifier;
        }
      }

      function formatFormula() {
        const parts = [];
        for (const s of DIE_TYPES) {
          if (state.pool[s] > 0) parts.push(`${state.pool[s]}d${s}`);
        }
        let str = parts.length ? parts.join(' + ') : '0';
        if (state.modifier > 0) str += ` + ${state.modifier}`;
        else if (state.modifier < 0) str += ` − ${Math.abs(state.modifier)}`;
        return str;
      }

      // ============================================================
      // 4. THREE.JS 3D ENGINE & PROCEDURAL POLYHEDRA
      // ============================================================
      let scene, camera, renderer, trayGroup, particleSystem;
      let activeDice = [];
      let particles = [];
      let animFrameId = null;
      let targetCamPos = new THREE.Vector3(...CAMERA_PRESETS[0].pos);
      let targetCamLook = new THREE.Vector3(...CAMERA_PRESETS[0].look);
      let currentCamLook = new THREE.Vector3(...CAMERA_PRESETS[0].look);
      let trayPulse = 0;
      let webglReady = false;

      const TRAY_RADIUS = 4.25;
      const FLOOR_Y = 0.0;

      // Texture cache per theme+sides+label
      const textureCache = new Map();

      function createFaceTexture(label, themeKey, sides, isTri = false, cornerLabels = null) {
        const key = `${themeKey}_${sides}_${label}_${cornerLabels ? cornerLabels.join('-') : ''}`;
        if (textureCache.has(key)) return textureCache.get(key);

        const theme = THEMES[themeKey];
        const size = 256;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const ctx = c.getContext('2d');

        // Rich marbled resin radial gradient
        const grad = ctx.createRadialGradient(size * 0.36, size * 0.32, size * 0.05, size * 0.5, size * 0.5, size * 0.72);
        grad.addColorStop(0, theme.accent);
        grad.addColorStop(1, theme.base);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);

        // Subtle organic marbling veins
        ctx.save();
        ctx.globalAlpha = 0.11;
        ctx.strokeStyle = theme.ink;
        ctx.lineWidth = 3;
        for (let i = 0; i < 6; i++) {
          ctx.beginPath();
          const sx = (i * 53 + Number(label || 1) * 19) % size;
          ctx.moveTo(sx, 0);
          ctx.bezierCurveTo(size - sx, size * 0.35, sx * 0.7, size * 0.7, (sx + 90) % size, size);
          ctx.stroke();
        }
        ctx.restore();

        // Subtle inner border for d6
        if (sides === 6) {
          ctx.strokeStyle = theme.ink;
          ctx.globalAlpha = 0.25;
          ctx.lineWidth = 6;
          ctx.strokeRect(18, 18, size - 36, size - 36);
          ctx.globalAlpha = 1;
        }

        // Draw numeral(s)
        ctx.fillStyle = theme.ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        if (sides === 4 && cornerLabels) {
          // 3 corner labels matching the 3 vertices of this tetrahedron triangle
          // UVs of equilateral triangle: v0=(0.5, 0.88), v1=(0.14, 0.24), v2=(0.86, 0.24)
          // Note: canvas Y is flipped relative to WebGL UV V!
          const pts = [
            { x: size * 0.50, y: size * 0.26, txt: String(cornerLabels[0]) },
            { x: size * 0.28, y: size * 0.72, txt: String(cornerLabels[1]) },
            { x: size * 0.72, y: size * 0.72, txt: String(cornerLabels[2]) }
          ];
          ctx.font = 'bold 46px Georgia, serif';
          pts.forEach(pt => {
            ctx.fillText(pt.txt, pt.x, pt.y);
          });
        } else {
          const text = String(label);
          const isCrit20 = (sides === 20 && Number(label) === 20);
          const fontSize = sides === 20 ? 74 : sides === 12 ? 82 : sides === 10 ? 76 : sides === 8 ? 82 : 112;
          ctx.font = `bold ${fontSize}px Georgia, serif`;

          if (isCrit20) {
            // Subtle golden halo behind 20
            ctx.save();
            ctx.shadowColor = '#fbbf24';
            ctx.shadowBlur = 18;
            ctx.fillStyle = '#fde68a';
            ctx.fillText(text, size / 2, size / 2 + (isTri ? 8 : 0));
            ctx.restore();
          } else {
            ctx.fillText(text, size / 2, size / 2 + (isTri ? 8 : 0));
          }

          // Underline 6 and 9 for readability
          if (text === '6' || text === '9') {
            ctx.fillRect(size / 2 - 22, size / 2 + fontSize * 0.44 + (isTri ? 8 : 0), 44, 6);
          }
        }

        const tex = new THREE.CanvasTexture(c);
        tex.anisotropy = 4;
        textureCache.set(key, tex);
        return tex;
      }

      // Build clean planar UVs & face normals for any polyhedron
      function buildPolyhedronData(sides, themeKey) {
        const theme = THEMES[themeKey];
        const matOpts = (tex) => new THREE.MeshStandardMaterial({
          map: tex,
          roughness: theme.rough,
          metalness: theme.metal
        });

        if (sides === 6) {
          const geom = new THREE.BoxGeometry(1.18, 1.18, 1.18);
          // Group order in BoxGeometry: +X, -X, +Y, -Y, +Z, -Z
          const faceVals = [1, 6, 2, 5, 3, 4];
          const normals = [
            new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
            new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
            new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)
          ];
          const mats = faceVals.map(v => matOpts(createFaceTexture(v, themeKey, 6, false)));
          const targets = {};
          faceVals.forEach((v, idx) => { targets[v] = normals[idx]; });
          return { geom, mats, targets, radius: 0.59, isD4: false };
        }

        if (sides === 4) {
          // Exact regular tetrahedron with 4 vertices labeled 1, 2, 3, 4
          const r = 0.96;
          const verts = [
            new THREE.Vector3( 1,  1,  1).normalize().multiplyScalar(r), // label 1
            new THREE.Vector3( 1, -1, -1).normalize().multiplyScalar(r), // label 2
            new THREE.Vector3(-1,  1, -1).normalize().multiplyScalar(r), // label 3
            new THREE.Vector3(-1, -1,  1).normalize().multiplyScalar(r)  // label 4
          ];
          // Outward-wound triangles
          const faces = [
            [0, 2, 1],
            [0, 1, 3],
            [0, 3, 2],
            [1, 2, 3]
          ];
          const positions = [];
          const uvs = [];
          const mats = [];
          const geom = new THREE.BufferGeometry();

          faces.forEach((f, fIdx) => {
            const vA = verts[f[0]], vB = verts[f[1]], vC = verts[f[2]];
            // Ensure outward normal
            const e1 = new THREE.Vector3().subVectors(vB, vA);
            const e2 = new THREE.Vector3().subVectors(vC, vA);
            const n = new THREE.Vector3().crossVectors(e1, e2);
            const centroid = new THREE.Vector3().add(vA).add(vB).add(vC).divideScalar(3);
            let ordered = f;
            if (n.dot(centroid) < 0) ordered = [f[0], f[2], f[1]];

            const p0 = verts[ordered[0]], p1 = verts[ordered[1]], p2 = verts[ordered[2]];
            positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
            // Map to equilateral UV matching createFaceTexture cornerLabels
            uvs.push(0.50, 0.88, 0.14, 0.24, 0.86, 0.24);
            const labels = [ordered[0] + 1, ordered[1] + 1, ordered[2] + 1];
            mats.push(matOpts(createFaceTexture(fIdx + 1, themeKey, 4, true, labels)));
            geom.addGroup(fIdx * 3, 3, fIdx);
          });

          geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
          geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
          geom.computeVertexNormals();

          // Target direction for value v (1..4) is the vertex direction pointing UP!
          const targets = {};
          verts.forEach((v, idx) => { targets[idx + 1] = v.clone().normalize(); });
          // Height from center to base face = r / 3
          return { geom, mats, targets, radius: r / 3, isD4: true };
        }

        if (sides === 10) {
          // Pentagonal Trapezohedron (10 kite faces)
          const h = 0.94;
          const ringR = 0.86;
          const d = 0.14;
          const topApex = new THREE.Vector3(0, h, 0);
          const botApex = new THREE.Vector3(0, -h, 0);
          const upper = [], lower = [];
          for (let k = 0; k < 5; k++) {
            const a1 = (k * 2 * Math.PI) / 5;
            const a2 = ((k + 0.5) * 2 * Math.PI) / 5;
            upper.push(new THREE.Vector3(Math.cos(a1) * ringR, d, Math.sin(a1) * ringR));
            lower.push(new THREE.Vector3(Math.cos(a2) * ringR, -d, Math.sin(a2) * ringR));
          }

          const kites = [];
          // 5 upper kites (values 1, 3, 5, 7, 9) and 5 lower kites (2, 4, 6, 8, 10)
          for (let k = 0; k < 5; k++) {
            const u0 = upper[k];
            const u1 = upper[(k + 1) % 5];
            const l0 = lower[k];
            kites.push({ pts: [topApex, u1, l0, u0], val: k * 2 + 1 });

            const lNext = lower[(k + 1) % 5];
            kites.push({ pts: [botApex, l0, u1, lNext], val: k * 2 + 2 });
          }

          const positions = [];
          const uvs = [];
          const mats = [];
          const targets = {};
          const geom = new THREE.BufferGeometry();

          kites.forEach((kite, idx) => {
            const [a, b, c, dPt] = kite.pts;
            // Two triangles: (a, b, c) and (a, c, dPt)
            const center = new THREE.Vector3().add(a).add(b).add(c).add(dPt).divideScalar(4);
            const e1 = new THREE.Vector3().subVectors(b, a);
            const e2 = new THREE.Vector3().subVectors(c, a);
            let n = new THREE.Vector3().crossVectors(e1, e2).normalize();
            let tri1 = [a, b, c], tri2 = [a, c, dPt];
            if (n.dot(center) < 0) {
              n.negate();
              tri1 = [a, c, b];
              tri2 = [a, dPt, c];
            }
            const upAxis = new THREE.Vector3().subVectors(a, c).normalize();
            const rightAxis = new THREE.Vector3().crossVectors(upAxis, n).normalize();

            const pushVert = (p) => {
              positions.push(p.x, p.y, p.z);
              const rel = new THREE.Vector3().subVectors(p, center);
              const u = 0.5 + rel.dot(rightAxis) * 0.52;
              const v = 0.5 + rel.dot(upAxis) * 0.48;
              uvs.push(u, v);
            };
            tri1.forEach(pushVert);
            tri2.forEach(pushVert);

            mats.push(matOpts(createFaceTexture(kite.val, themeKey, 10, false)));
            geom.addGroup(idx * 6, 6, idx);
            targets[kite.val] = n.clone();
          });

          geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
          geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
          geom.computeVertexNormals();
          return { geom, mats, targets, radius: 0.68, isD4: false };
        }

        // d8, d12, d20 — group coplanar triangles from Three.js primitives
        let rawGeom, radius;
        if (sides === 8)  { rawGeom = new THREE.OctahedronGeometry(0.92, 0); radius = 0.54; }
        if (sides === 12) { rawGeom = new THREE.DodecahedronGeometry(0.90, 0); radius = 0.72; }
        if (sides === 20) { rawGeom = new THREE.IcosahedronGeometry(0.94, 0); radius = 0.74; }

        const nonIdx = rawGeom.index ? rawGeom.toNonIndexed() : rawGeom;
        const posAttr = nonIdx.getAttribute('position');
        const triCount = posAttr.count / 3;

        const faceGroups = [];
        for (let t = 0; t < triCount; t++) {
          const v0 = new THREE.Vector3().fromBufferAttribute(posAttr, t * 3);
          const v1 = new THREE.Vector3().fromBufferAttribute(posAttr, t * 3 + 1);
          const v2 = new THREE.Vector3().fromBufferAttribute(posAttr, t * 3 + 2);
          const e1 = new THREE.Vector3().subVectors(v1, v0);
          const e2 = new THREE.Vector3().subVectors(v2, v0);
          const n = new THREE.Vector3().crossVectors(e1, e2).normalize();

          let group = faceGroups.find(g => g.normal.dot(n) > 0.99);
          if (!group) {
            group = { normal: n.clone(), tris: [] };
            faceGroups.push(group);
          }
          group.tris.push([v0, v1, v2]);
        }

        const positions = [];
        const uvs = [];
        const mats = [];
        const targets = {};
        const geom = new THREE.BufferGeometry();
        let cursor = 0;

        faceGroups.forEach((g, fIdx) => {
          const val = fIdx + 1;
          // Centroid of face
          const center = new THREE.Vector3();
          let vCount = 0;
          g.tris.forEach(tri => tri.forEach(v => { center.add(v); vCount++; }));
          center.divideScalar(vCount);

          // Orthonormal basis in face plane
          const refUp = Math.abs(g.normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
          const right = new THREE.Vector3().crossVectors(refUp, g.normal).normalize();
          const up = new THREE.Vector3().crossVectors(g.normal, right).normalize();

          // Max projection radius for clean UV scaling
          let maxR = 0.001;
          g.tris.forEach(tri => tri.forEach(v => {
            const rel = new THREE.Vector3().subVectors(v, center);
            const dist = Math.hypot(rel.dot(right), rel.dot(up));
            if (dist > maxR) maxR = dist;
          }));
          const uvScale = 0.44 / maxR;

          g.tris.forEach(tri => {
            tri.forEach(v => {
              positions.push(v.x, v.y, v.z);
              const rel = new THREE.Vector3().subVectors(v, center);
              uvs.push(0.5 + rel.dot(right) * uvScale, 0.5 + rel.dot(up) * uvScale);
            });
          });

          const count = g.tris.length * 3;
          geom.addGroup(cursor, count, fIdx);
          cursor += count;
          mats.push(matOpts(createFaceTexture(val, themeKey, sides, sides !== 12)));
          targets[val] = g.normal.clone();
        });

        geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geom.computeVertexNormals();
        rawGeom.dispose();

        return { geom, mats, targets, radius, isD4: false };
      }

      function initThree() {
        const container = document.getElementById('arena-container');
        const canvas = document.getElementById('three-canvas');
        if (!window.THREE || !canvas) return;

        try {
          renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
          renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
          renderer.shadowMap.enabled = true;
          renderer.shadowMap.type = THREE.PCFSoftShadowMap;
          renderer.toneMapping = THREE.ACESFilmicToneMapping;
          renderer.toneMappingExposure = 1.15;
          webglReady = true;
        } catch (err) {
          webglReady = false;
          return;
        }

        scene = new THREE.Scene();

        const w = container.clientWidth || 640;
        const h = container.clientHeight || 420;
        camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 100);
        camera.position.copy(targetCamPos);
        camera.lookAt(currentCamLook);
        renderer.setSize(w, h, false);

        // Lighting — Dramatic tabletop forge illumination
        const ambient = new THREE.AmbientLight(0xd8e2f5, 0.58);
        scene.add(ambient);

        const mainSpot = new THREE.SpotLight(0xfff0d4, 1.55, 35, Math.PI / 4, 0.45, 1.2);
        mainSpot.position.set(4.5, 13.5, 5.5);
        mainSpot.castShadow = true;
        mainSpot.shadow.mapSize.width = 1024;
        mainSpot.shadow.mapSize.height = 1024;
        mainSpot.shadow.bias = -0.0006;
        scene.add(mainSpot);

        const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.45);
        rimLight.position.set(-7, 6, -6);
        scene.add(rimLight);

        const warmGlow = new THREE.PointLight(0xe5b95c, 0.55, 16);
        warmGlow.position.set(0, 3.2, 0);
        scene.add(warmGlow);

        // Build Octagonal Velvet & Mahogany Dice Tray
        buildTray();

        // Spawn initial die so arena opens rich & alive
        spawnPreviewDice();

        // Resize handler
        const handleResize = () => {
          if (!renderer || !camera) return;
          const cw = container.clientWidth || 640;
          const ch = container.clientHeight || 420;
          camera.aspect = cw / ch;
          camera.updateProjectionMatrix();
          renderer.setSize(cw, ch, false);
        };
        window.addEventListener('resize', handleResize);
        if (typeof ResizeObserver !== 'undefined') {
          new ResizeObserver(handleResize).observe(container);
        }

        // Flick-to-roll drag interaction on canvas
        let dragStart = null;
        canvas.addEventListener('pointerdown', (e) => {
          dragStart = { x: e.clientX, y: e.clientY, t: performance.now() };
        });
        window.addEventListener('pointerup', (e) => {
          if (!dragStart) return;
          const dx = e.clientX - dragStart.x;
          const dy = e.clientY - dragStart.y;
          const dt = Math.max(16, performance.now() - dragStart.t);
          dragStart = null;
          if (Math.hypot(dx, dy) > 18) {
            const vx = Math.max(-12, Math.min(12, (dx / dt) * 14));
            const vz = Math.max(-12, Math.min(12, (dy / dt) * 14));
            triggerRoll({ vx, vz });
          }
        });

        animate();
      }

      function buildTray() {
        trayGroup = new THREE.Group();

        // Procedural velvet felt texture with faint arcane compass ring
        const c = document.createElement('canvas');
        c.width = 512;
        c.height = 512;
        const ctx = c.getContext('2d');
        const g = ctx.createRadialGradient(256, 256, 30, 256, 256, 256);
        g.addColorStop(0, '#17382e');
        g.addColorStop(0.75, '#0e251f');
        g.addColorStop(1, '#081713');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 512, 512);

        // Subtle felt grain
        ctx.fillStyle = 'rgba(255,255,255,0.025)';
        for (let i = 0; i < 3200; i++) {
          ctx.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
        }

        // Arcane gold compass rings
        ctx.strokeStyle = 'rgba(229, 185, 92, 0.22)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(256, 256, 178, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(256, 256, 166, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(256, 256, 86, 0, Math.PI * 2); ctx.stroke();

        // 8 radial ticks
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4;
          ctx.beginPath();
          ctx.moveTo(256 + Math.cos(a) * 86, 256 + Math.sin(a) * 86);
          ctx.lineTo(256 + Math.cos(a) * 166, 256 + Math.sin(a) * 166);
          ctx.stroke();
        }

        const feltTex = new THREE.CanvasTexture(c);
        const feltMat = new THREE.MeshStandardMaterial({ map: feltTex, roughness: 0.92, metalness: 0.04 });
        const feltMesh = new THREE.Mesh(new THREE.CylinderGeometry(TRAY_RADIUS + 0.35, TRAY_RADIUS + 0.35, 0.25, 8), feltMat);
        feltMesh.position.y = -0.125;
        feltMesh.receiveShadow = true;
        trayGroup.add(feltMesh);

        // Octagonal mahogany wooden rim walls
        const woodMat = new THREE.MeshStandardMaterial({ color: 0x3b2214, roughness: 0.42, metalness: 0.12 });
        const goldMat = new THREE.MeshStandardMaterial({ color: 0xd9ab4c, roughness: 0.28, metalness: 0.78 });

        const segs = 8;
        const rimR = TRAY_RADIUS + 0.42;
        const sideLen = 2 * rimR * Math.tan(Math.PI / segs) + 0.14;
        for (let i = 0; i < segs; i++) {
          const angle = (i + 0.5) * (2 * Math.PI / segs);
          const wall = new THREE.Mesh(new THREE.BoxGeometry(sideLen, 0.95, 0.42), woodMat);
          wall.position.set(Math.cos(angle) * rimR, 0.32, Math.sin(angle) * rimR);
          wall.rotation.y = -angle + Math.PI / 2;
          wall.castShadow = true;
          wall.receiveShadow = true;
          trayGroup.add(wall);

          // Gold inlay strip on top of rim
          const trim = new THREE.Mesh(new THREE.BoxGeometry(sideLen * 0.96, 0.05, 0.10), goldMat);
          trim.position.set(Math.cos(angle) * rimR, 0.81, Math.sin(angle) * rimR);
          trim.rotation.y = -angle + Math.PI / 2;
          trayGroup.add(trim);
        }

        scene.add(trayGroup);
      }

      function clearActiveDice() {
        for (const d of activeDice) {
          scene.remove(d.mesh);
          d.geom.dispose();
          d.mats.forEach(m => m.dispose());
          if (d.edgeGeom) d.edgeGeom.dispose();
          if (d.edgeMat) d.edgeMat.dispose();
        }
        activeDice = [];
      }

      function computeTargetQuaternion(localDir, yawAngle) {
        const up = new THREE.Vector3(0, 1, 0);
        const alignQ = new THREE.Quaternion().setFromUnitVectors(localDir.clone().normalize(), up);
        const yawQ = new THREE.Quaternion().setFromAxisAngle(up, yawAngle);
        return yawQ.multiply(alignQ);
      }

      function createDieMesh(sides, themeKey, targetVal, startPos, vel, isGhost = false) {
        const data = buildPolyhedronData(sides, themeKey);
        if (isGhost) {
          data.mats.forEach(m => {
            m.transparent = true;
            m.opacity = 0.55;
          });
        }
        const mesh = new THREE.Mesh(data.geom, data.mats);
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        // Crisp bevel wireframe edges
        const edgeGeom = new THREE.EdgesGeometry(data.geom, 14);
        const edgeMat = new THREE.LineBasicMaterial({
          color: THEMES[themeKey].edge,
          transparent: true,
          opacity: isGhost ? 0.35 : 0.72
        });
        const edges = new THREE.LineSegments(edgeGeom, edgeMat);
        mesh.add(edges);

        mesh.position.copy(startPos);
        mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
        scene.add(mesh);

        const yaw = Math.random() * Math.PI * 2;
        const targetDir = data.targets[targetVal] || new THREE.Vector3(0, 1, 0);
        const targetQuat = computeTargetQuaternion(targetDir, yaw);

        return {
          sides,
          targetVal,
          mesh,
          geom: data.geom,
          mats: data.mats,
          edgeGeom,
          edgeMat,
          radius: data.radius,
          pos: startPos.clone(),
          vel: vel.clone(),
          angVel: new THREE.Vector3(
            (Math.random() - 0.5) * 16,
            (Math.random() - 0.5) * 14,
            (Math.random() - 0.5) * 16
          ),
          targetQuat,
          settled: false,
          settleBlend: 0,
          bounces: 0,
          isGhost
        };
      }

      function spawnPreviewDice() {
        if (!webglReady) return;
        clearActiveDice();
        const diceList = getPoolArray();
        const count = Math.min(diceList.length, MAX_DICE);
        if (count === 0) return;

        for (let i = 0; i < count; i++) {
          const sides = diceList[i];
          const angle = (i / Math.max(1, count)) * Math.PI * 2;
          const dist = count === 1 ? 0 : Math.min(2.3, 1.05 + count * 0.14);
          const pos = new THREE.Vector3(Math.cos(angle) * dist, 0, Math.sin(angle) * dist);
          const die = createDieMesh(sides, state.theme, sides, pos, new THREE.Vector3(0, 0, 0), false);
          die.pos.y = die.radius;
          die.mesh.position.copy(die.pos);
          die.mesh.quaternion.copy(die.targetQuat);
          die.settled = true;
          die.settleBlend = 1;
          activeDice.push(die);
        }
      }

      function spawnParticles(pos, colorHex, count = 42) {
        if (!webglReady) return;
        for (let i = 0; i < count; i++) {
          const geo = new THREE.OctahedronGeometry(0.07 + Math.random() * 0.06, 0);
          const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1 });
          const m = new THREE.Mesh(geo, mat);
          m.position.copy(pos).add(new THREE.Vector3(0, 0.5, 0));
          scene.add(m);
          const angle = Math.random() * Math.PI * 2;
          const speed = 1.8 + Math.random() * 4.5;
          particles.push({
            mesh: m,
            vel: new THREE.Vector3(Math.cos(angle) * speed, 3.2 + Math.random() * 4.2, Math.sin(angle) * speed),
            life: 1.0
          });
        }
      }

      let lastTime = performance.now();
      let pendingFinishCallback = null;

      function animate() {
        animFrameId = requestAnimationFrame(animate);
        const now = performance.now();
        const dt = Math.min(0.04, (now - lastTime) / 1000);
        lastTime = now;

        if (!webglReady) return;

        // Smooth camera interpolation
        camera.position.lerp(targetCamPos, 0.07);
        currentCamLook.lerp(targetCamLook, 0.07);
        camera.lookAt(currentCamLook);

        // Update Dice Physics
        let allSettled = true;
        const GRAVITY = -26;

        for (let i = 0; i < activeDice.length; i++) {
          const d = activeDice[i];
          if (d.settled) continue;
          allSettled = false;

          // Gravity & position
          d.vel.y += GRAVITY * dt;
          d.pos.addScaledVector(d.vel, dt);

          // Floor bounce
          if (d.pos.y < FLOOR_Y + d.radius) {
            d.pos.y = FLOOR_Y + d.radius;
            if (Math.abs(d.vel.y) > 1.1) {
              d.vel.y = -d.vel.y * 0.44;
              d.vel.x *= 0.78;
              d.vel.z *= 0.78;
              d.angVel.multiplyScalar(0.72);
              d.bounces++;
              playDiceBounce(Math.abs(d.vel.y) / 7, false);
            } else {
              d.vel.y = 0;
              d.vel.x *= Math.pow(0.06, dt);
              d.vel.z *= Math.pow(0.06, dt);
              d.angVel.multiplyScalar(Math.pow(0.05, dt));
            }
          }

          // Circular/Octagonal tray wall collisions
          const rDist = Math.hypot(d.pos.x, d.pos.z);
          const maxR = TRAY_RADIUS - d.radius - 0.15;
          if (rDist > maxR) {
            const nx = d.pos.x / rDist;
            const nz = d.pos.z / rDist;
            d.pos.x = nx * maxR;
            d.pos.z = nz * maxR;
            const vn = d.vel.x * nx + d.vel.z * nz;
            if (vn > 0) {
              d.vel.x -= 1.68 * vn * nx;
              d.vel.z -= 1.68 * vn * nz;
              playDiceBounce(Math.min(1, vn / 8), true);
            }
          }

          // Simple die-to-die elastic separation
          for (let j = i + 1; j < activeDice.length; j++) {
            const o = activeDice[j];
            const dx = d.pos.x - o.pos.x;
            const dz = d.pos.z - o.pos.z;
            const dist = Math.hypot(dx, dz);
            const minDist = (d.radius + o.radius) * 1.18;
            if (dist > 0.001 && dist < minDist && Math.abs(d.pos.y - o.pos.y) < 1.1) {
              const overlap = (minDist - dist) * 0.5;
              const nx = dx / dist;
              const nz = dz / dist;
              d.pos.x += nx * overlap;
              d.pos.z += nz * overlap;
              o.pos.x -= nx * overlap;
              o.pos.z -= nz * overlap;
              const push = 1.6;
              d.vel.x += nx * push;
              d.vel.z += nz * push;
              o.vel.x -= nx * push;
              o.vel.z -= nz * push;
            }
          }

          // Spin while airborne; slerp smoothly to exact winning face as velocity drops
          const speed = d.vel.length();
          if (d.bounces >= 1 && speed < 3.6 && d.pos.y <= d.radius + 0.35) {
            d.settleBlend = Math.min(1, d.settleBlend + dt * 3.4);
            d.mesh.quaternion.slerp(d.targetQuat, Math.min(1, dt * (6 + d.settleBlend * 14)));
            if (d.settleBlend >= 0.98 && speed < 0.22 && d.pos.y <= d.radius + 0.02) {
              d.mesh.quaternion.copy(d.targetQuat);
              d.pos.y = d.radius;
              d.vel.set(0, 0, 0);
              d.settled = true;
            }
          } else {
            const qDelta = new THREE.Quaternion().setFromEuler(
              new THREE.Euler(d.angVel.x * dt, d.angVel.y * dt, d.angVel.z * dt)
            );
            d.mesh.quaternion.premultiply(qDelta);
          }

          d.mesh.position.copy(d.pos);
        }

        // Check roll completion
        if (state.rolling && allSettled && activeDice.length > 0) {
          state.rolling = false;
          if (pendingFinishCallback) {
            const cb = pendingFinishCallback;
            pendingFinishCallback = null;
            cb();
          }
        }

        // Update Particles
        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i];
          p.life -= dt * 1.15;
          p.vel.y -= 12 * dt;
          p.mesh.position.addScaledVector(p.vel, dt);
          p.mesh.rotation.x += 5 * dt;
          p.mesh.rotation.y += 4 * dt;
          p.mesh.material.opacity = Math.max(0, p.life);
          p.mesh.scale.setScalar(Math.max(0.01, p.life));
          if (p.life <= 0) {
            scene.remove(p.mesh);
            p.mesh.geometry.dispose();
            p.mesh.material.dispose();
            particles.splice(i, 1);
          }
        }

        renderer.render(scene, camera);
      }

      // ============================================================
      // 5. ROLL EXECUTION & RESULT EVALUATION
      // ============================================================
      // Mesa dos Amigos (amigos.js) pode trocar o sorteio local pelo do servidor:
      // ForjaDados.rollProvider(pedido) devolve uma Promise com { a: [valores], b?: [valores] } (ou null para não rolar),
      // ou devolve null/undefined para o jogo sortear aqui mesmo, como sempre.
      function triggerRoll(flick = null) {
        if (state.waitingServer) return;
        const diceList = getPoolArray();
        if (diceList.length === 0) {
          showToast('Adicione pelo menos 1 dado na bancada.');
          return;
        }
        ensureAudio();

        const provider = window.ForjaDados && window.ForjaDados.rollProvider;
        const pending = provider
          ? provider({ dice: diceList.slice(), mode: state.mode, modifier: state.modifier, formula: formatFormula() })
          : null;
        if (pending && typeof pending.then === 'function') {
          state.waitingServer = true;
          setRollBusy(true);
          pending
            .then((values) => { if (values) executeRoll(diceList, values, flick); })
            .catch(() => showToast('Não deu para rolar agora. Tente de novo.'))
            .finally(() => { state.waitingServer = false; setRollBusy(false); });
          return;
        }
        executeRoll(diceList, null, flick);
      }

      function setRollBusy(busy) {
        const btn = document.getElementById('btn-roll');
        btn.disabled = busy;
        btn.classList.toggle('opacity-60', busy);
      }

      function executeRoll(diceList, given, flick) {
        // Generate exact outcomes up front so 3D physics lands strictly on the rolled face
        // (given = valores sorteados pelo servidor da Mesa dos Amigos)
        let setCount = 0;
        const rollSet = () => {
          const fixed = given ? (setCount++ === 0 ? given.a : given.b) : null;
          return diceList.map((s, i) => ({ sides: s, val: fixed ? fixed[i] : Math.floor(Math.random() * s) + 1 }));
        };
        let chosenSet = [];
        let discardedSet = [];
        let droppedIdx = -1;
        let total = 0;

        if (state.mode === 'adv' || state.mode === 'dis') {
          const setA = rollSet();
          const setB = rollSet();
          const sumA = setA.reduce((acc, d) => acc + d.val, 0);
          const sumB = setB.reduce((acc, d) => acc + d.val, 0);
          const pickA = state.mode === 'adv' ? sumA >= sumB : sumA <= sumB;
          chosenSet = pickA ? setA : setB;
          discardedSet = pickA ? setB : setA;
          total = (pickA ? sumA : sumB) + state.modifier;
        } else if (state.mode === 'dropLow' && diceList.length >= 2) {
          chosenSet = rollSet();
          let minVal = Infinity;
          chosenSet.forEach((d, idx) => {
            if (d.val < minVal) { minVal = d.val; droppedIdx = idx; }
          });
          total = chosenSet.reduce((acc, d, idx) => acc + (idx === droppedIdx ? 0 : d.val), 0) + state.modifier;
        } else {
          chosenSet = rollSet();
          total = chosenSet.reduce((acc, d) => acc + d.val, 0) + state.modifier;
        }

        // Hide previous overlay while airborne
        const resultCard = document.getElementById('result-card');
        resultCard.classList.remove('animate-pop');
        resultCard.style.opacity = '0';

        // Spawn 3D dice (for adv/dis with 1 die, show both dice, the discarded one translucent!)
        const visualSpecs = [];
        chosenSet.forEach((d, idx) => {
          visualSpecs.push({ sides: d.sides, val: d.val, isGhost: idx === droppedIdx });
        });
        if ((state.mode === 'adv' || state.mode === 'dis') && discardedSet.length <= 3 && visualSpecs.length + discardedSet.length <= MAX_DICE) {
          discardedSet.forEach(d => visualSpecs.push({ sides: d.sides, val: d.val, isGhost: true }));
        }

        const finishRoll = () => {
          // Record empirical data & session luck
          state.empiricalCounts[total] = (state.empiricalCounts[total] || 0) + 1;
          state.empiricalTotal++;

          if (state.currentDist) {
            state.sessionRolls++;
            state.sessionSumActual += total;
            state.sessionSumExpected += state.currentDist.ev;
            state.sessionSumVar += state.currentDist.variance;
          }

          // Detect Natural 20 or Natural 1 on primary d20 rolls
          const singleD20 = (chosenSet.length === 1 && chosenSet[0].sides === 20);
          const isNat20 = singleD20 && chosenSet[0].val === 20;
          const isNat1 = singleD20 && chosenSet[0].val === 1;

          if (isNat20) {
            playCritSound(true);
            spawnParticles(activeDice[0] ? activeDice[0].pos : new THREE.Vector3(), 0xfbbf24, 52);
          } else if (isNat1) {
            playCritSound(false);
            spawnParticles(activeDice[0] ? activeDice[0].pos : new THREE.Vector3(), 0xf43f5e, 34);
          }

          // Build breakdown text
          const diceStr = chosenSet.map((d, idx) => idx === droppedIdx ? `(${d.val}✗)` : `${d.val}`).join(' + ');
          let breakdown = `[${diceStr}]`;
          if (discardedSet.length) {
            const discSum = discardedSet.reduce((a, b) => a + b.val, 0);
            breakdown += ` vs descartado [${discSum}]`;
          }
          if (state.modifier !== 0) {
            breakdown += state.modifier > 0 ? ` + ${state.modifier}` : ` − ${Math.abs(state.modifier)}`;
          }

          // Show Result Overlay
          const totalEl = document.getElementById('result-total');
          const tagEl = document.getElementById('result-tag');
          const breakEl = document.getElementById('result-breakdown');

          totalEl.textContent = total;
          breakEl.textContent = breakdown;

          if (isNat20) {
            tagEl.textContent = 'CRÍTICO 20!';
            tagEl.className = 'text-[10px] font-extrabold uppercase tracking-widest px-2 py-0.5 rounded-full bg-amber-400 text-slate-950';
            totalEl.className = 'font-display text-3xl sm:text-4xl font-bold text-amber-300 leading-none';
          } else if (isNat1) {
            tagEl.textContent = 'FALHA CRÍTICA';
            tagEl.className = 'text-[10px] font-extrabold uppercase tracking-widest px-2 py-0.5 rounded-full bg-rose-500 text-white';
            totalEl.className = 'font-display text-3xl sm:text-4xl font-bold text-rose-400 leading-none';
          } else if (total >= state.dc) {
            tagEl.textContent = `SUCESSO (≥ CD ${state.dc})`;
            tagEl.className = 'text-[10px] font-extrabold uppercase tracking-widest px-2 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 border border-emerald-400/40';
            totalEl.className = 'font-display text-3xl sm:text-4xl font-bold text-emerald-300 leading-none';
          } else {
            tagEl.textContent = `ABAIXO DA CD ${state.dc}`;
            tagEl.className = 'text-[10px] font-extrabold uppercase tracking-widest px-2 py-0.5 rounded-full bg-slate-700/80 text-slate-300';
            totalEl.className = 'font-display text-3xl sm:text-4xl font-bold text-amber-100 leading-none';
          }

          resultCard.style.opacity = '1';
          void resultCard.offsetWidth;
          resultCard.classList.add('animate-pop');

          // Add to History
          const timeStr = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          state.history.unshift({
            id: Date.now() + Math.random(),
            formula: formatFormula(),
            mode: state.mode,
            total,
            breakdown,
            isNat20,
            isNat1,
            passed: total >= state.dc,
            time: timeStr,
            label: given && given.label ? given.label : ''
          });
          if (state.history.length > 40) state.history.pop();

          renderHistory();
          updateLuckMeter();
          updateChartData();

          const onFinished = window.ForjaDados && window.ForjaDados.onRollFinished;
          if (onFinished) {
            try { onFinished({ total, chosenSet, droppedIdx, given }); } catch (e) { /* Mesa dos Amigos: não quebra o jogo */ }
          }
        };

        if (!webglReady) {
          finishRoll();
          return;
        }

        clearActiveDice();
        state.rolling = true;
        pendingFinishCallback = finishRoll;

        const baseVx = flick ? flick.vx : (Math.random() - 0.5) * 6;
        const baseVz = flick ? flick.vz : -4.2 - Math.random() * 2.6;

        visualSpecs.forEach((spec, idx) => {
          const spread = (idx - (visualSpecs.length - 1) / 2) * 0.95;
          const startPos = new THREE.Vector3(
            Math.max(-2.6, Math.min(2.6, spread + (Math.random() - 0.5) * 0.5)),
            3.6 + Math.random() * 1.4 + idx * 0.18,
            flick ? (Math.random() - 0.5) * 1.2 : 2.3 + (Math.random() - 0.5) * 0.8
          );
          const vel = new THREE.Vector3(
            baseVx + (Math.random() - 0.5) * 3.2,
            -1.5 - Math.random() * 2.0,
            baseVz + (Math.random() - 0.5) * 2.5
          );
          const die = createDieMesh(spec.sides, state.theme, spec.val, startPos, vel, spec.isGhost);
          activeDice.push(die);
        });
      }

      // ============================================================
      // 6. CHART.JS PROBABILITY VISUALIZER
      // ============================================================
      let probChart = null;

      function initChart() {
        const ctx = document.getElementById('prob-chart');
        if (!ctx || !window.Chart) return;

        probChart = new Chart(ctx, {
          type: 'bar',
          data: {
            labels: [],
            datasets: [
              {
                label: 'Probabilidade Exata (%)',
                data: [],
                backgroundColor: [],
                borderColor: [],
                borderWidth: 1,
                borderRadius: 4,
                order: 2
              },
              {
                label: 'Empírico da Sessão (%)',
                type: 'line',
                data: [],
                borderColor: '#f59e0b',
                backgroundColor: 'rgba(245, 158, 11, 0.25)',
                borderWidth: 2,
                pointRadius: 2.5,
                pointBackgroundColor: '#fde68a',
                tension: 0.25,
                order: 1
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 220 },
            plugins: {
              legend: {
                display: true,
                labels: { color: '#cbd5e1', boxWidth: 10, font: { size: 11 } }
              },
              tooltip: {
                backgroundColor: 'rgba(12, 16, 26, 0.94)',
                borderColor: 'rgba(229, 185, 92, 0.4)',
                borderWidth: 1,
                titleColor: '#fde68a',
                bodyColor: '#e2e8f0',
                callbacks: {
                  label: (c) => `${c.dataset.label}: ${Number(c.parsed.y).toFixed(2)}%`
                }
              }
            },
            scales: {
              x: {
                grid: { color: 'rgba(148, 163, 184, 0.08)' },
                ticks: { color: '#94a3b8', font: { size: 10 }, maxTicksLimit: 12 }
              },
              y: {
                beginAtZero: true,
                grid: { color: 'rgba(148, 163, 184, 0.1)' },
                ticks: {
                  color: '#94a3b8',
                  font: { size: 10 },
                  callback: (v) => `${v}%`
                }
              }
            }
          }
        });
      }

      function updateChartData() {
        const dist = state.currentDist;
        if (!dist || !probChart) return;

        const labels = [];
        const exactData = [];
        const empData = [];
        const bgColors = [];
        const borderColors = [];

        for (let v = dist.min; v <= dist.max; v++) {
          labels.push(String(v));
          const p = (dist.pmf.get(v) || 0) * 100;
          exactData.push(Number(p.toFixed(3)));

          if (state.empiricalTotal > 0) {
            empData.push(Number((((state.empiricalCounts[v] || 0) / state.empiricalTotal) * 100).toFixed(3)));
          } else {
            empData.push(null);
          }

          if (v >= state.dc) {
            bgColors.push('rgba(16, 185, 129, 0.58)');
            borderColors.push('rgba(52, 211, 153, 0.9)');
          } else {
            bgColors.push('rgba(71, 85, 105, 0.42)');
            borderColors.push('rgba(100, 116, 139, 0.65)');
          }
        }

        probChart.data.labels = labels;
        probChart.data.datasets[0].data = exactData;
        probChart.data.datasets[0].backgroundColor = bgColors;
        probChart.data.datasets[0].borderColor = borderColors;
        probChart.data.datasets[1].data = empData;
        probChart.update();
      }

      // ============================================================
      // 7. UI RENDERING & STATE SYNCHRONIZATION
      // ============================================================
      function recalcAndRender(resetEmpirical = false, respawn3D = false) {
        if (resetEmpirical) {
          state.empiricalCounts = {};
          state.empiricalTotal = 0;
        }

        state.currentDist = computeDistribution();
        const dist = state.currentDist;

        // Clamp DC slider to [min, max]
        const slider = document.getElementById('dc-slider');
        slider.min = dist.min;
        slider.max = Math.max(dist.min, dist.max);
        if (state.dc < dist.min || state.dc > dist.max) {
          state.dc = Math.round(dist.ev);
        }
        slider.value = state.dc;

        // Compute P(X >= DC)
        let pSuccess = 0;
        for (const [v, p] of dist.pmf.entries()) {
          if (v >= state.dc) pSuccess += p;
        }

        document.getElementById('formula-badge').textContent = formatFormula();
        const modeBadge = document.getElementById('mode-badge');
        const modeNames = { normal: '', adv: 'Vantagem', dis: 'Desvantagem', dropLow: 'Drop Min' };
        if (state.mode !== 'normal') {
          modeBadge.textContent = modeNames[state.mode];
          modeBadge.classList.remove('hidden');
        } else {
          modeBadge.classList.add('hidden');
        }

        document.getElementById('mod-display').textContent = state.modifier >= 0 ? `+${state.modifier}` : `−${Math.abs(state.modifier)}`;
        document.getElementById('kpi-ev').textContent = dist.ev.toFixed(2);
        document.getElementById('kpi-sd').textContent = dist.sd.toFixed(2);
        document.getElementById('kpi-prob').textContent = `${(pSuccess * 100).toFixed(1)}%`;
        document.getElementById('dc-value').textContent = state.dc;
        document.getElementById('dc-min').textContent = `Min: ${dist.min}`;
        document.getElementById('dc-median').textContent = `Mediana: ${dist.median}`;
        document.getElementById('dc-max').textContent = `Max: ${dist.max}`;

        renderDiceSelector();
        renderModeButtons();
        updateChartData();
        updateLuckMeter();

        if (respawn3D && !state.rolling) {
          spawnPreviewDice();
        }
      }

      function renderDiceSelector() {
        const container = document.getElementById('dice-selector');
        container.innerHTML = '';
        for (const s of DIE_TYPES) {
          const count = state.pool[s];
          const card = document.createElement('div');
          card.className = `die-chip rounded-xl p-2 flex flex-col items-center justify-between gap-1.5 border ${
            count > 0
              ? 'bg-amber-500/12 border-amber-400/50 text-amber-100'
              : 'bg-slate-950/65 border-slate-800 text-slate-300'
          }`;

          card.innerHTML = `
            <button type="button" data-add="${s}" class="w-full flex flex-col items-center gap-0.5 focus:outline-none">
              <span class="font-display text-base font-bold ${count > 0 ? 'text-amber-300' : 'text-slate-200'}">d${s}</span>
              <span class="text-[10px] text-slate-400">E=${((s + 1) / 2).toFixed(1)}</span>
            </button>
            <div class="w-full flex items-center justify-between bg-slate-900/90 rounded-lg px-1 py-0.5 border border-slate-800">
              <button type="button" data-dec="${s}" class="w-5 h-5 flex items-center justify-center text-xs text-slate-400 hover:text-rose-300 font-bold">−</button>
              <span class="font-mono text-xs font-bold ${count > 0 ? 'text-amber-300' : 'text-slate-500'}">${count}</span>
              <button type="button" data-inc="${s}" class="w-5 h-5 flex items-center justify-center text-xs text-slate-400 hover:text-emerald-300 font-bold">+</button>
            </div>
          `;
          container.appendChild(card);
        }

        container.querySelectorAll('[data-add], [data-inc]').forEach(btn => {
          btn.addEventListener('click', () => {
            if (blockedByLock()) return;
            const s = Number(btn.getAttribute('data-add') || btn.getAttribute('data-inc'));
            if (getTotalDiceCount() >= MAX_DICE) {
              showToast(`Máximo de ${MAX_DICE} dados simultâneos na mesa.`);
              return;
            }
            state.pool[s]++;
            recalcAndRender(true, true);
          });
        });

        container.querySelectorAll('[data-dec]').forEach(btn => {
          btn.addEventListener('click', () => {
            if (blockedByLock()) return;
            const s = Number(btn.getAttribute('data-dec'));
            if (state.pool[s] > 0) {
              state.pool[s]--;
              recalcAndRender(true, true);
            }
          });
        });
      }

      function renderModeButtons() {
        document.querySelectorAll('.mode-btn').forEach(btn => {
          const m = btn.getAttribute('data-mode');
          const active = m === state.mode;
          btn.className = `mode-btn py-1.5 px-2 rounded-lg text-xs font-semibold transition ${
            active
              ? 'bg-amber-400 text-slate-950 shadow'
              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
          }`;
        });
      }

      function updateLuckMeter() {
        const titleEl = document.getElementById('luck-title');
        const zEl = document.getElementById('luck-z');
        const countEl = document.getElementById('sample-count');
        countEl.textContent = `${state.empiricalTotal} ${state.empiricalTotal === 1 ? 'amostra' : 'amostras'}`;

        if (state.sessionRolls === 0 || state.sessionSumVar <= 0) {
          titleEl.textContent = 'Aguardando primeira rolagem…';
          zEl.textContent = '0.00σ';
          zEl.className = 'font-mono text-sm font-bold text-slate-400';
          return;
        }

        const z = (state.sessionSumActual - state.sessionSumExpected) / Math.sqrt(state.sessionSumVar);
        zEl.textContent = `${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`;

        if (z >= 1.5) {
          titleEl.textContent = 'Abençoado pelos Deuses';
          zEl.className = 'font-mono text-sm font-bold text-amber-300';
        } else if (z >= 0.45) {
          titleEl.textContent = 'Maré Favorável';
          zEl.className = 'font-mono text-sm font-bold text-emerald-400';
        } else if (z > -0.45) {
          titleEl.textContent = 'Equilíbrio Estatístico';
          zEl.className = 'font-mono text-sm font-bold text-sky-300';
        } else if (z > -1.5) {
          titleEl.textContent = 'Abaixo da Média';
          zEl.className = 'font-mono text-sm font-bold text-orange-300';
        } else {
          titleEl.textContent = 'Maldição do Dado';
          zEl.className = 'font-mono text-sm font-bold text-rose-400';
        }
      }

      function renderHistory() {
        const list = document.getElementById('history-list');
        document.getElementById('history-count').textContent = `${state.history.length} ${state.history.length === 1 ? 'entrada' : 'entradas'}`;

        if (state.history.length === 0) {
          list.innerHTML = '<p class="text-xs text-slate-500 italic py-4 text-center">Lance os dados na arena 3D para registrar o histórico.</p>';
          return;
        }

        list.innerHTML = state.history.map(item => {
          const badgeClass = item.isNat20
            ? 'bg-amber-400 text-slate-950'
            : item.isNat1
              ? 'bg-rose-500 text-white'
              : item.passed
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-slate-800 text-slate-200 border border-slate-700';

          return `
            <div class="flex items-center justify-between gap-2 bg-slate-950/60 border border-slate-800/80 rounded-xl px-3 py-2">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-mono font-semibold text-amber-200">${item.formula}</span>
                  <span class="text-[10px] text-slate-500">${item.time}</span>
                  ${item.label ? `<span class="text-[10px] font-semibold text-violet-300">${item.label}</span>` : ''}
                </div>
                <p class="text-[11px] font-mono text-slate-400 truncate">${item.breakdown}</p>
              </div>
              <span class="shrink-0 font-mono text-sm font-bold px-2.5 py-1 rounded-lg ${badgeClass}">${item.total}</span>
            </div>
          `;
        }).join('');
      }

      // Série de atributos da Mesa dos Amigos em andamento: a bancada fica travada.
      function blockedByLock() {
        if (!state.locked) return false;
        showToast('Série de atributos em andamento: só o botão Rolar funciona.');
        return true;
      }

      let toastTimer = null;
      function showToast(msg) {
        const el = document.getElementById('toast');
        el.textContent = msg;
        el.style.opacity = '1';
        el.style.transform = 'translateY(0)';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          el.style.opacity = '0';
          el.style.transform = 'translateY(8px)';
        }, 2300);
      }

      // ============================================================
      // 8. EVENT BINDINGS & INIT
      // ============================================================
      function bindEvents() {
        document.getElementById('btn-roll').addEventListener('click', () => triggerRoll());

        document.getElementById('btn-clear-pool').addEventListener('click', () => {
          if (blockedByLock()) return;
          for (const s of DIE_TYPES) state.pool[s] = 0;
          state.modifier = 0;
          state.mode = 'normal';
          recalcAndRender(true, true);
        });

        document.getElementById('btn-mod-minus').addEventListener('click', () => {
          if (blockedByLock()) return;
          state.modifier = Math.max(-20, state.modifier - 1);
          recalcAndRender(true, false);
        });
        document.getElementById('btn-mod-plus').addEventListener('click', () => {
          if (blockedByLock()) return;
          state.modifier = Math.min(30, state.modifier + 1);
          recalcAndRender(true, false);
        });

        document.querySelectorAll('.mode-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (blockedByLock()) return;
            state.mode = btn.getAttribute('data-mode');
            recalcAndRender(true, false);
          });
        });

        document.getElementById('dc-slider').addEventListener('input', (e) => {
          state.dc = Number(e.target.value);
          recalcAndRender(false, false);
        });

        // Presets
        document.querySelectorAll('.preset-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (blockedByLock()) return;
            const p = btn.getAttribute('data-preset');
            for (const s of DIE_TYPES) state.pool[s] = 0;
            state.modifier = 0;
            state.mode = 'normal';
            if (p === 'd20')      { state.pool[20] = 1; state.modifier = 5; state.dc = 15; }
            if (p === 'adv')      { state.pool[20] = 1; state.mode = 'adv'; state.dc = 15; }
            if (p === 'stat')     { state.pool[6] = 4; state.mode = 'dropLow'; state.dc = 13; }
            if (p === 'fireball') { state.pool[6] = 8; state.dc = 28; }
            recalcAndRender(true, false);
            triggerRoll();
          });
        });

        // Material Themes
        document.querySelectorAll('.theme-swatch').forEach(btn => {
          btn.addEventListener('click', () => {
            state.theme = btn.getAttribute('data-theme');
            document.querySelectorAll('.theme-swatch').forEach(b => {
              b.classList.remove('ring-2', 'ring-amber-400');
              b.classList.add('ring-1', 'ring-white/20');
            });
            btn.classList.remove('ring-1', 'ring-white/20');
            btn.classList.add('ring-2', 'ring-amber-400');
            showToast(`Material: ${THEMES[state.theme].name}`);
            if (!state.rolling) spawnPreviewDice();
          });
        });

        // Camera Preset
        document.getElementById('btn-camera').addEventListener('click', () => {
          state.cameraIdx = (state.cameraIdx + 1) % CAMERA_PRESETS.length;
          const preset = CAMERA_PRESETS[state.cameraIdx];
          targetCamPos.set(...preset.pos);
          targetCamLook.set(...preset.look);
          document.getElementById('camera-label').textContent = preset.name;
        });

        // Sound Toggle
        document.getElementById('btn-sound').addEventListener('click', () => {
          state.soundEnabled = !state.soundEnabled;
          const icon = document.getElementById('sound-icon');
          icon.setAttribute('data-lucide', state.soundEnabled ? 'volume-2' : 'volume-x');
          icon.classList.toggle('text-emerald-400', state.soundEnabled);
          icon.classList.toggle('text-slate-500', !state.soundEnabled);
          if (window.lucide) window.lucide.createIcons();
          showToast(state.soundEnabled ? 'Áudio ativado' : 'Áudio silenciado');
        });

        // Monte Carlo +1,000 Simulation
        document.getElementById('btn-sim-1000').addEventListener('click', () => {
          if (blockedByLock()) return;
          if (getTotalDiceCount() === 0) {
            showToast('Adicione pelo menos 1 dado para simular.');
            return;
          }
          for (let i = 0; i < 1000; i++) {
            const val = sampleOnceFromPool();
            state.empiricalCounts[val] = (state.empiricalCounts[val] || 0) + 1;
            state.empiricalTotal++;
          }
          updateChartData();
          updateLuckMeter();
          showToast('+1.000 rolagens Monte Carlo adicionadas à curva empírica!');
        });

        // Reset Session
        document.getElementById('btn-reset-session').addEventListener('click', () => {
          state.history = [];
          state.empiricalCounts = {};
          state.empiricalTotal = 0;
          state.sessionRolls = 0;
          state.sessionSumActual = 0;
          state.sessionSumExpected = 0;
          state.sessionSumVar = 0;
          renderHistory();
          updateLuckMeter();
          updateChartData();
          showToast('Sessão e estatísticas zeradas.');
        });

        // Keyboard Shortcut (Space to roll)
        window.addEventListener('keydown', (e) => {
          if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON') {
            e.preventDefault();
            triggerRoll();
          }
        });
      }

      // Ponte para a Mesa dos Amigos (amigos.js). Sem ela, o jogo funciona igualzinho.
      window.ForjaDados = Object.assign(window.ForjaDados || {}, {
        state,
        DIE_TYPES,
        recalcAndRender,
        showToast,
        triggerRoll,
        rollProvider: null,   // definido pelo amigos.js
        onRollFinished: null  // definido pelo amigos.js
      });

      window.addEventListener('load', () => {
        if (window.lucide) window.lucide.createIcons();
        initChart();
        bindEvents();
        recalcAndRender(false, false);
        initThree();
      });
    })();
