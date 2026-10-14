// Synthesises the music bed with ffmpeg only (sine and triangle waves, a chord change, a soft echo, slow fades). No audio file is used.
const cp = require('child_process');
const T = 22.4;
const A = [220, 261.63, 329.63, 392, 110]; // A minor 9 feel
const F = [174.61, 220, 261.63, 329.63, 87.31]; // F major 7
const args = ['-y', '-loglevel', 'error'];
const labels = [];
const chains = [];
let idx = 0;
const add = (freq, type, start, dur, vol) => {
  const src = type === 'sine' ? `sine=f=${freq}:d=${dur}:r=44100` : `aevalsrc='0.6*(2/PI)*asin(sin(2*PI*${freq}*t))':d=${dur}:s=44100`;
  args.push('-f', 'lavfi', '-i', src);
  const l = `n${idx}`;
  chains.push(`[${idx}:a]volume=${vol},afade=t=in:st=0:d=2.2,afade=t=out:st=${(dur - 2.2).toFixed(2)}:d=2.2,adelay=${Math.round(start * 1000)}|${Math.round(start * 1000)}[${l}]`);
  labels.push(`[${l}]`);
  idx++;
};
A.forEach((f, i) => {
  add(f, 'sine', 0, 12.6, i === 4 ? 0.16 : 0.1);
  add(f * 1.004, 'tri', 0, 12.6, 0.035);
});
F.forEach((f, i) => {
  add(f, 'sine', 10.6, 11.8, i === 4 ? 0.16 : 0.1);
  add(f * 1.004, 'tri', 10.6, 11.8, 0.035);
});
const filter = `${chains.join(';')};${labels.join('')}amix=inputs=${labels.length}:normalize=0,tremolo=f=0.18:d=0.25,lowpass=f=1800,aecho=0.8:0.6:420|760:0.35|0.22,afade=t=in:st=0:d=1.5,afade=t=out:st=${T - 2.2}:d=2.2,volume=8,alimiter=limit=0.9,atrim=0:${T},aformat=sample_rates=44100:channel_layouts=stereo[out]`;
args.push('-filter_complex', filter, '-map', '[out]', 'vid/music.wav');
const r = cp.spawnSync('ffmpeg', args, { encoding: 'utf8' });
console.log(r.status, r.stderr.slice(0, 600));
