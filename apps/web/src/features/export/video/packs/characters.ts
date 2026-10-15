import { clamp01 } from '../ease';
import type { Draw, DrawKit } from './kit';

/**
 * THE CARTOON DENTIST AND PATIENT. Two friendly flat people drawn in code (our own simple shapes: round heads, a scrub cap, a white coat, a tee shirt), used as an optional
 * opening and closing scene in every look. They have a few gentle poses (wave, point, smile, worried, happy) that are only transforms: an arm turning about the shoulder,
 * a small bob, a blink. Speech bubbles carry the story's plain words, in English or Arabic (right to left, the patient on the start side). Pure drawing, a function of the
 * second like every other scene.
 */

export type Mood = 'smile' | 'worried' | 'happy';
export type Arm = 'rest' | 'wave' | 'point' | 'cheer';

export interface Pose {
  mood: Mood;
  /** The arm on the far side from the other person (the near arm points). */
  arm: Arm;
}

export interface Look {
  skin: string;
  hair: string;
  /** The coat (dentist) or the tee shirt (patient). */
  cloth: string;
  /** The cap and the collar (dentist) or the hair band (patient). */
  trim: string;
  pants: string;
  dentist: boolean;
}

/** The height of a person, feet to the top of the head, in the person's own units. */
export const PERSON_H = 930;

const ink = '#2a2f3a';

const circle = (g: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
};

/**
 * One person, standing with the feet at (0, 0) and the face towards +x, in units where the person is `PERSON_H` high. `t` is the second (for the small idle motion and the
 * wave); `pop` is 0..1 for the way the person comes in.
 */
export function drawPerson(g: CanvasRenderingContext2D, look: Look, pose: Pose, t: number, pop: number, pointAt: number): void {
  const bob = Math.sin(t * 2.1) * 5;
  const blink = (t % 3.4) > 3.28 ? 0.1 : 1;
  const s = 0.6 + 0.4 * pop;
  g.save();
  g.globalAlpha *= clamp01(pop * 2);
  g.scale(s, s);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  // the shadow on the floor
  g.fillStyle = 'rgba(16,24,40,0.12)';
  g.beginPath();
  g.ellipse(0, 6, 190, 22, 0, 0, Math.PI * 2);
  g.fill();
  // legs and shoes
  g.fillStyle = look.pants;
  g.beginPath();
  g.roundRect(-96, -300, 78, 290, 22);
  g.roundRect(18, -300, 78, 290, 22);
  g.fill();
  g.fillStyle = ink;
  g.beginPath();
  g.ellipse(-52, -8, 66, 24, 0, 0, Math.PI * 2);
  g.ellipse(62, -8, 66, 24, 0, 0, Math.PI * 2);
  g.fill();

  g.translate(0, bob * 0.5);
  // the far arm (behind the body)
  const arm = (shoulderX: number, angleDeg: number, bendDeg: number, point: boolean) => {
    g.save();
    g.translate(shoulderX, -610);
    g.rotate((angleDeg * Math.PI) / 180);
    g.strokeStyle = look.cloth;
    g.lineWidth = 58;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, 150);
    g.stroke();
    g.translate(0, 150);
    g.rotate((bendDeg * Math.PI) / 180);
    g.strokeStyle = look.dentist ? look.cloth : look.skin;
    g.lineWidth = look.dentist ? 52 : 40;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, 130);
    g.stroke();
    g.fillStyle = look.skin;
    circle(g, 0, 150, 34);
    g.fill();
    if (point) {
      g.strokeStyle = look.skin;
      g.lineWidth = 20;
      g.beginPath();
      g.moveTo(0, 150);
      g.lineTo(0, 215);
      g.stroke();
    }
    g.restore();
  };
  const wave = Math.sin(t * 5.2) * 14;
  const far = pose.arm;
  if (far === 'wave') arm(-140, 155, -26 + wave, false);
  else if (far === 'cheer') arm(-140, 160 + Math.sin(t * 4) * 6, 0, false);
  else arm(-140, 10 + Math.sin(t * 2.1) * 2, 8, false);

  // the body
  g.fillStyle = look.cloth;
  g.beginPath();
  g.roundRect(-150, -660, 300, 400, 70);
  g.fill();
  if (look.dentist) {
    // coat opening in the trim colour, with a small pocket
    g.fillStyle = look.trim;
    g.beginPath();
    g.moveTo(-58, -660);
    g.lineTo(58, -660);
    g.lineTo(0, -520);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(16,24,40,0.12)';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(0, -520);
    g.lineTo(0, -270);
    g.stroke();
    g.beginPath();
    g.roundRect(70, -450, 56, 64, 12);
    g.stroke();
  } else {
    g.fillStyle = look.trim;
    g.beginPath();
    g.ellipse(0, -655, 62, 26, 0, 0, Math.PI * 2);
    g.fill();
  }
  // the near arm: points at the other person, or rests
  if (pose.mood === 'worried' || pose.arm === 'rest' || pose.arm === 'wave' || pose.arm === 'cheer') arm(140, -10 - Math.sin(t * 2.1) * 2, -8, false);
  else arm(140, -pointAt, 0, true);
  // the neck and the head
  g.fillStyle = look.skin;
  g.beginPath();
  g.roundRect(-30, -690, 60, 60, 16);
  g.fill();
  g.save();
  g.translate(0, -780 + bob);
  g.rotate((pose.mood === 'happy' ? Math.sin(t * 1.6) * 3 : pose.mood === 'worried' ? -3 : 0) * (Math.PI / 180));
  circle(g, -126, 10, 26);
  g.fill();
  circle(g, 126, 10, 26);
  g.fill();
  circle(g, 0, 0, 132);
  g.fill();
  // the hair or the cap
  g.fillStyle = look.dentist ? look.trim : look.hair;
  g.beginPath();
  g.arc(0, -6, 138, Math.PI * 1.04, Math.PI * 1.96);
  g.closePath();
  g.fill();
  if (look.dentist) {
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(-134, -52, 268, 14);
  } else {
    g.beginPath();
    g.ellipse(-92, -46, 48, 60, -0.5, 0, Math.PI * 2);
    g.fill();
  }
  // eyes, brows, cheeks
  g.fillStyle = ink;
  for (const ex of [-48, 48]) {
    g.beginPath();
    g.ellipse(ex, 4, 12, 16 * blink, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = ink;
  g.lineWidth = 8;
  for (const ex of [-48, 48]) {
    g.beginPath();
    if (pose.mood === 'worried') {
      g.moveTo(ex - 22 * Math.sign(ex), -34 - 10);
      g.lineTo(ex + 20 * Math.sign(ex), -34 + 6);
    } else {
      g.moveTo(ex - 20, -34);
      g.quadraticCurveTo(ex, -46, ex + 20, -34);
    }
    g.stroke();
  }
  g.fillStyle = 'rgba(240,110,110,0.32)';
  for (const ex of [-82, 82]) {
    circle(g, ex, 48, 20);
    g.fill();
  }
  // the mouth
  if (pose.mood === 'happy') {
    g.fillStyle = '#7a2a3a';
    g.beginPath();
    g.moveTo(-56, 52);
    g.quadraticCurveTo(0, 130, 56, 52);
    g.closePath();
    g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.moveTo(-50, 54);
    g.lineTo(50, 54);
    g.quadraticCurveTo(46, 84, 0, 88);
    g.quadraticCurveTo(-46, 84, -50, 54);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(16,24,40,0.15)';
    g.lineWidth = 3;
    for (const tx of [-25, 0, 25]) {
      g.beginPath();
      g.moveTo(tx, 56);
      g.lineTo(tx, 86);
      g.stroke();
    }
  } else if (pose.mood === 'worried') {
    // a small open mouth showing a few yellow teeth
    g.fillStyle = '#7a2a3a';
    g.beginPath();
    g.ellipse(0, 70, 34, 20, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#e3c76a';
    g.fillRect(-26, 54, 18, 16);
    g.fillRect(-4, 54, 18, 16);
    g.fillRect(18, 54, 14, 16);
  } else {
    g.strokeStyle = '#7a2a3a';
    g.lineWidth = 9;
    g.beginPath();
    g.moveTo(-40, 56);
    g.quadraticCurveTo(0, 100, 40, 56);
    g.stroke();
  }
  g.restore();
  g.restore();
}

export interface Bubble {
  text: string;
  /** Where the tail points to (the speaker's head), in film pixels. */
  tailX: number;
  tailY: number;
}

/** The two people and what each looks like in the look's own colours. */
export function looksFor(k: DrawKit): { dentist: Look; patient: Look } {
  const c = k.col;
  return {
    dentist: { skin: '#e9b995', hair: '#2b2118', cloth: '#ffffff', trim: c.accent, pants: k.mixHex(c.deep, '#2a3140', 0.5), dentist: true },
    patient: { skin: '#f3cdb0', hair: '#5a3b26', cloth: k.mixHex(c.accent, '#ffffff', 0.45), trim: k.mixHex(c.accent, '#ffffff', 0.7), pants: '#3a4a66', dentist: false },
  };
}

/** The scene of the two people. */
export function castScene(k: DrawKit): Draw<'cast'> {
  const { W, H, rtl, tall, wide, E, col, M } = k;
  const looks = looksFor(k);
  const scale = tall ? 0.8 : wide ? 0.64 : 0.52;
  const feetY = tall ? H - 230 : wide ? H - 60 : H - 80;
  const gapX = tall ? W * 0.27 : wide ? W * 0.2 : W * 0.23;
  const sizes = tall ? [54, 48, 42, 36] : wide ? [46, 42, 38, 34] : [38, 34, 30, 27];
  const bubbleW = tall ? 560 : wide ? 620 : 440;

  const bubble = (b: Bubble, x: number, u: number, at: number, from: 'start' | 'end') => {
    const g = k.cx;
    const kk = E.segBack(u, at, at + 0.5);
    if (kk <= 0) return;
    const f = k.fit(b.text, (sz) => k.bodyFont(sz, 700), sizes, bubbleW - 70, 4, 1.22, 'start');
    const h = f.lay.height + 56;
    const left = Math.min(W - 40 - bubbleW, Math.max(40, x - bubbleW / 2));
    const top = b.tailY - 60 - h;
    g.save();
    g.globalAlpha *= clamp01(kk * 1.4);
    g.translate(Math.min(W - 60, Math.max(60, b.tailX)), b.tailY - 60);
    g.scale(0.7 + 0.3 * kk, 0.7 + 0.3 * kk);
    g.translate(-Math.min(W - 60, Math.max(60, b.tailX)), -(b.tailY - 60));
    g.fillStyle = col.surface;
    g.strokeStyle = col.accent;
    g.lineWidth = 6;
    k.rr(left, top, bubbleW, h, 40);
    g.fill();
    g.stroke();
    // the tail
    const tx = Math.min(left + bubbleW - 60, Math.max(left + 60, b.tailX));
    g.beginPath();
    g.moveTo(tx - 26, top + h - 2);
    g.lineTo(b.tailX, b.tailY - 8);
    g.lineTo(tx + 26, top + h - 2);
    g.closePath();
    g.fillStyle = col.surface;
    g.fill();
    g.beginPath();
    g.moveTo(tx - 26, top + h);
    g.lineTo(b.tailX, b.tailY - 8);
    g.lineTo(tx + 26, top + h);
    g.stroke();
    g.fillStyle = col.surface;
    g.fillRect(tx - 24, top + h - 7, 48, 12);
    g.restore();
    k.words(b.text, { x: left + 35, y: top + 28, w: bubbleW - 70, size: f.size, font: f.font, color: col.ink, lh: f.lh, u, start: at + 0.2, per: 0.09, mode: 'words', align: 'start' });
    void from;
  };

  return (s, u, d) => {
    const g = k.cx;
    // the room: the look's background, a soft round light, a floor
    g.fillStyle = col.bg;
    g.fillRect(0, 0, W, H);
    g.fillStyle = col.soft;
    g.beginPath();
    g.arc(W / 2, feetY - 330 * scale, 520 * scale + (tall ? 120 : 0), 0, Math.PI * 2);
    g.fill();
    g.fillStyle = k.mixHex(col.bg, col.accent, 0.12);
    g.fillRect(0, feetY - 4, W, H - feetY + 4);
    // the words on top
    if (s.lead.on && s.lead.text) {
      const size = tall ? 70 : wide ? 60 : 50;
      const f = k.fit(s.lead.text, k.titleFont, [size, size * 0.86, size * 0.74, size * 0.64], W - 2 * M.m, tall ? 4 : 3, 1.12, 'center');
      k.words(s.lead.text, { x: M.m, y: tall ? 120 : 80, w: W - 2 * M.m, size: f.size, font: f.font, color: col.ink, lh: f.lh, align: 'center', u, start: 0.15, per: 0.08, mode: k.S.reveal === 'fade' ? 'fade' : 'words' });
    }
    const intro = s.role === 'intro';
    // the patient stands on the start side, the dentist on the other; they face one another
    const px = rtl ? W / 2 + gapX : W / 2 - gapX;
    const dx = rtl ? W / 2 - gapX : W / 2 + gapX;
    const tPatient = intro ? 1.0 : 0.5;
    const tDentist = intro ? Math.max(2.9, d * 0.52) : 2.0;
    const kp = E.segBack(u, 0, 0.7);
    const kd = E.segBack(u, 0.15, 0.85);
    const patientPose: Pose = intro ? { mood: u < tDentist + 0.4 ? 'worried' : 'smile', arm: 'rest' } : { mood: 'happy', arm: u > 2.6 ? 'cheer' : 'rest' };
    const dentistPose: Pose = u < tPatient ? { mood: 'smile', arm: 'wave' } : u < tDentist ? { mood: 'smile', arm: 'rest' } : { mood: 'smile', arm: intro ? 'point' : u > 3.0 ? 'wave' : 'rest' };
    const place = (x: number, face: 1 | -1, look: Look, pose: Pose, pop: number, point: number) => {
      g.save();
      g.translate(x, feetY);
      g.scale(scale * face, scale);
      drawPerson(g, look, pose, u, pop, point);
      g.restore();
    };
    place(px, rtl ? -1 : 1, looks.patient, patientPose, kp, 0);
    // the dentist's pointing arm is raised towards the patient while the dentist speaks
    place(dx, rtl ? 1 : -1, looks.dentist, dentistPose, kd, 70 + Math.sin(u * 3) * 6);
    if (intro && u > 0.5 && u < tDentist + 0.3) {
      // a little sparkle of worry above the patient: three small drops
      g.save();
      g.fillStyle = col.accent;
      g.globalAlpha = 0.5 + 0.3 * Math.sin(u * 6);
      circle(g, px + (rtl ? -1 : 1) * 150 * scale, feetY - 880 * scale, 9 * scale * 1.6);
      g.fill();
      g.restore();
    }
    if (!intro && u > 0.4) {
      // sparkles round the new smile
      g.save();
      g.fillStyle = col.accent;
      for (let i = 0; i < 4; i++) {
        const a = 0.5 + 0.5 * Math.sin(u * 4 + i * 1.7);
        const sx = px + (i % 2 ? 1 : -1) * (150 + i * 20) * scale;
        const sy = feetY - (760 + i * 60) * scale;
        g.globalAlpha = 0.35 + 0.5 * a;
        g.save();
        g.translate(sx, sy);
        g.rotate(Math.PI / 4);
        g.fillRect(-9 * scale * 1.6, -9 * scale * 1.6, 18 * scale * 1.6, 18 * scale * 1.6);
        g.restore();
      }
      g.restore();
    }
    if (s.patient.on && s.patient.text) bubble({ text: s.patient.text, tailX: px, tailY: feetY - (PERSON_H + 10) * scale }, px, u, tPatient, 'start');
    if (s.dentist.on && s.dentist.text) bubble({ text: s.dentist.text, tailX: dx, tailY: feetY - (PERSON_H + 10) * scale }, dx, u, tDentist, 'end');
  };
}
