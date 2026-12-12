// Offline companion to docs/agents/fleet/2026-09-25-yarnkin-films/render-scene.cjs.
// Use approved product captures. Neither a live page nor arbitrary HTML enters the renderer.
const { readFileSync, mkdirSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { resolve, dirname, join } = require('node:path');
const { homedir } = require('node:os');

const root = process.env.SOCIAL_REPOS || join(homedir(), 'git');
const fonts = 'yarnkin/web/src/web/assets/fonts/';
const styles = {
  yarnkin: [
    'yarnkin/web/src/web/assets/brand/kit/yarnkin-lockup.svg',
    fonts + 'source-serif-4-latin-vf.woff2',
    '#f6eedd',
    '#33261e',
    '#8a5a12',
    'yarnkin.com',
  ],
  sporbok: [
    'available/public/brand/sporbok-lockup.svg',
    fonts + 'source-sans-3-latin-vf.woff2',
    '#fbfaf8',
    '#16141f',
    '#c24418',
    'sporbok.is',
  ],
  reiknis: [
    'accounting/public/brand/lockup-light.svg',
    'accounting/public/fonts/Inter-Variable.woff2',
    '#f3f1ee',
    '#302334',
    '#502b59',
    'reiknis.is',
  ],
};
function validate({ brand, scenes }) {
  if (
    !Object.hasOwn(styles, brand) ||
    !Array.isArray(scenes) ||
    ![2, 3].includes(scenes.length)
  )
    throw Error('Choose a brand and two or three scenes');
  for (const { file, title, line } of scenes) {
    if (
      typeof file !== 'string' ||
      !/^[^/\\]+\.png$/.test(file) ||
      ![title, line].every(
        (t) => typeof t === 'string' && t.trim() && t.length <= 70
      )
    )
      throw Error('Use a local PNG filename, title and line per scene');
  }
}
function asset(file, type) {
  return 'data:' + type + ';base64,' + readFileSync(file).toString('base64');
}

async function render(input, out) {
  const brief = JSON.parse(readFileSync(input, 'utf8'));
  validate(brief);
  const { brand, scenes } = brief;
  const [mark, font, paper, ink, accent, domain] = styles[brand];
  const { chromium } = require(require.resolve('playwright-core', {
    paths: [join(root, 'accounting'), process.cwd()],
  }));
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const [cut, height] of [
      ['feed', 1350],
      ['vertical', 1920],
    ]) {
      const vertical = height === 1920;
      const page = await browser.newPage({
        viewport: { width: 1080, height },
        javaScriptEnabled: false,
      });
      await page.setContent(`<!doctype html><html lang="is"><meta charset="utf-8">
      <style>
        @font-face{font-family:brand;src:url("${asset(
          join(root, font),
          'font/woff2'
        )}")}
        @font-face{font-family:body;src:url("${asset(
          join(root, fonts + 'source-sans-3-latin-vf.woff2'),
          'font/woff2'
        )}")}
        *{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 10% 52%,white,transparent 72%),${paper};font:500 43px/1.16 body;color:${ink}}
        main{width:884px;margin:0 auto;padding-top:${vertical ? 242 : 70}px}
        header,footer{display:flex;align-items:center;justify-content:space-between}
        header img{width:294px;height:86px;object-fit:contain;object-position:left}
        small,footer{font:650 31px body;color:${accent};letter-spacing:.04em}
        h1{font:650 ${
          brand === 'reiknis' ? 77 : 88
        }px/1.04 brand;letter-spacing:-.037em;text-wrap:balance;margin:0;display:flex;align-items:center;height:${
        vertical ? 300 : 240
      }px}
        section{height:${
          vertical ? 768 : 622
        }px;display:grid;place-items:center}
        section img{max-width:100%;max-height:${
          vertical ? 754 : 606
        }px;min-width:0;border-radius:29px;box-shadow:0 16px 40px #291b1519}
        p{height:112px;display:flex;align-items:center;text-wrap:balance;margin:${
          vertical ? 62 : 34
        }px 0 42px}
        footer{gap:28px}aside{display:flex;gap:10px;flex:1}i{height:7px;flex:1;border-radius:6px;background:${accent};opacity:.19}i.on{opacity:1}
      </style><main><header><img src="${asset(
        join(root, mark),
        'image/svg+xml'
      )}"><small>${brand === 'yarnkin' ? '' : 'SÝNIGÖGN'}</small></header>
      <h1></h1><section><img></section><p></p><footer><aside>${'<i></i>'.repeat(
        scenes.length
      )}</aside>${domain}</footer></main></html>`);
      const files = [];
      for (const [index, { file, title, line }] of scenes.entries()) {
        await page.evaluate(
          async ({ title, line, image, index }) => {
            document.querySelector('h1').textContent = title;
            document.querySelector('p').textContent = line;
            document.querySelector('section img').src = image;
            document.querySelectorAll('i')[index].className = 'on';
            await Promise.all([...document.images].map((i) => i.decode()));
            await document.fonts.ready;
            for (const tag of ['h1', 'p', 'section']) {
              const el = document.querySelector(tag);
              if (
                el.scrollWidth > el.clientWidth ||
                el.scrollHeight > el.clientHeight
              )
                throw Error('Shorten ' + tag + ' in scene ' + (index + 1));
            }
          },
          {
            title,
            line,
            image: asset(join(dirname(input), file), 'image/png'),
            index,
          }
        );
        const path = join(out, brand + '-' + cut + '-' + (index + 1) + '.png');
        await page.screenshot({ path });
        files.push(path);
      }
      await page.close();
      const seconds = 12 / files.length;
      const filters = files
        .slice(1)
        .map(
          (_, i) =>
            `[${i ? 'mix' + i : '0:v'}][${
              i + 1
            }:v]xfade=transition=fade:duration=0.4:offset=${
              (i + 1) * seconds - 0.2
            }[mix${i + 1}]`
        );
      execFileSync(
        'ffmpeg',
        [
          '-nostdin',
          '-loglevel',
          'error',
          '-y',
          ...files.flatMap((f) => [
            '-loop',
            '1',
            '-framerate',
            '30',
            '-t',
            String(seconds + 0.4),
            '-i',
            f,
          ]),
          '-filter_complex_threads',
          '2',
          '-filter_complex',
          filters.join(';'),
          '-map',
          '[mix' + (files.length - 1) + ']',
          '-t',
          '12',
          '-threads',
          '4',
          '-c:v',
          'libx264',
          '-crf',
          '16',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          join(out, brand + '-' + cut + '.mp4'),
        ],
        { stdio: 'inherit' }
      );
    }
  } finally {
    await browser.close();
  }
}
if (require.main === module)
  render(resolve(process.argv[2]), resolve(process.argv[3])).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = { validate };
