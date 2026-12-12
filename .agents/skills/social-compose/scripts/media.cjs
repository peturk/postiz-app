// Local checks for the standard short social cut. No network or publishing.
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

function validateStreams(streams, height, sound) {
  const [video] = streams.filter((s) => s.codec_type === 'video');
  const audio = streams.filter((s) => s.codec_type === 'audio');
  const still = sound === 'still';
  if (
    !video ||
    video.width !== 1080 ||
    video.height !== height ||
    video.codec_name !== (still ? 'png' : 'h264') ||
    Number(video.nb_read_frames) !== (still ? 1 : 360) ||
    streams.length !== 1 + audio.length
  )
    throw Error('Wrong dimensions, codec or decoded frame count');
  if (
    !still &&
    (video.pix_fmt !== 'yuv420p' ||
      video.avg_frame_rate !== '30/1' ||
      Number(video.duration) !== 12)
  )
    throw Error('Expected a 12 second 30 fps H.264 yuv420p cut');
  if (
    !['still', 'silent', 'audio'].includes(sound) ||
    audio.length !== (sound === 'audio' ? 1 : 0)
  )
    throw Error('Sound plan and encoded tracks disagree');
}

function inspect(file, height, sound) {
  const result = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-threads',
      '1',
      '-count_frames',
      '-show_streams',
      '-of',
      'json',
      resolve(file),
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
  validateStreams(JSON.parse(result).streams, height, sound);
}

const checks = ['framing', 'legibility', 'motion', 'evidence', 'sound'];
function verify(review, identity) {
  if (
    review.brand !== identity.brand ||
    review.soundPlan !== identity.soundPlan ||
    review.digest !== identity.digest
  )
    throw Error('Brand, sound plan or package changed. Review the new files.');
  for (const key of checks) {
    if (typeof review[key] !== 'string' || !review[key].trim())
      throw Error('Missing inspection note for ' + key);
  }
  if (review.decision !== 'pass') throw Error('Visual review pending');
}

function identify(dir, brand, soundPlan) {
  if (
    !['yarnkin', 'sporbok', 'reiknis'].includes(brand) ||
    !['silent', 'audio'].includes(soundPlan)
  )
    throw Error('Specify brand and silent or audio');
  const files = ['feed.png', 'vertical.mp4', 'posts.txt'].map((name) =>
    join(dir, name)
  );
  inspect(files[0], 1350, 'still');
  inspect(files[1], 1920, soundPlan);
  const hashes = files.map((f) => {
    const data = readFileSync(f);
    if (!data.length) throw Error('Empty package file');
    return createHash('sha256').update(data).digest('hex');
  });
  const digest = createHash('sha256')
    .update(JSON.stringify([brand, soundPlan, ...hashes]))
    .digest('hex');
  return { brand, soundPlan, digest };
}

function parseArgs(args) {
  const [mode, dir, brand, sound, record] = args;
  if (
    !['init', 'verify'].includes(mode) ||
    args.length !== (mode === 'init' ? 4 : 5) ||
    args.some((a) => !a.trim())
  )
    throw Error(
      'Expected init directory brand sound-plan or verify directory brand sound-plan review.json'
    );
  return { mode, dir, brand, sound, record };
}

if (require.main === module) {
  try {
    const { mode, dir, brand, sound, record } = parseArgs(
      process.argv.slice(2)
    );
    const identity = identify(dir, brand, sound);
    if (mode === 'verify') {
      verify(JSON.parse(readFileSync(record, 'utf8')), identity);
      console.log(
        'Media review passed. Publishing requires separate authorization.'
      );
    } else {
      const notes = Object.fromEntries(checks.map((k) => [k, '']));
      console.log(
        JSON.stringify({ ...identity, ...notes, decision: 'hold' }, null, 2)
      );
    }
  } catch (e) {
    console.error('Media held. ' + e.message);
    process.exitCode = 1;
  }
}
module.exports = { inspect, validateStreams, verify, parseArgs };
