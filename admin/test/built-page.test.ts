// @vitest-environment node
// The built page (admin/dist as `npm run build` makes it): the phone-first rules of
// M4-T40's third bullet, no external script or style, no typed control, no markup APIs.
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_DIR, buildPage } from '../scripts/build.ts';

let out = '';
let html = '';
let css = '';
let js = '';

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'cupmark-admin-'));
  await buildPage(out);
  html = readFileSync(join(out, 'index.html'), 'utf8');
  css = readFileSync(join(out, 'app.css'), 'utf8');
  js = readFileSync(join(out, 'app.js'), 'utf8');
});

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

/** The declarations of every rule, with the at-rule they sit in. */
function declarations(source: string): { atRule: string; selector: string; property: string; value: string }[] {
  const found: { atRule: string; selector: string; property: string; value: string }[] = [];
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const walk = (text: string, atRule: string): void => {
    const re = /([^{}]+)\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const head = (match[1] ?? '').trim();
      const body = match[2] ?? '';
      if (head.startsWith('@media')) {
        walk(body, head);
        continue;
      }
      for (const part of body.split(';')) {
        const [property, ...rest] = part.split(':');
        if (property !== undefined && rest.length > 0) {
          found.push({ atRule, selector: head, property: property.trim(), value: rest.join(':').trim() });
        }
      }
    }
  };
  walk(clean, '');
  return found;
}

const px = (value: string, rootPx = 16): number | undefined => {
  const m = /^(-?\d*\.?\d+)(px|rem|em)$/.exec(value);
  if (m === null) return undefined;
  return Number(m[1]) * (m[2] === 'px' ? 1 : rootPx);
};

describe('phone first', () => {
  it('has the viewport tag, with safe areas (viewport-fit=cover)', () => {
    expect(html).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/);
  });

  it('declares no fixed width, min-width or flex basis over 360 px', () => {
    const wide = declarations(css).filter(
      (d) => ['width', 'min-width', 'flex-basis', 'height-fixed'].includes(d.property) && (px(d.value) ?? 0) > 360,
    );
    expect(wide).toEqual([]);
    // Caps are fine and only widen on larger screens.
    const caps = declarations(css).filter((d) => d.property === 'max-width' && px(d.value) !== undefined);
    expect(caps.length).toBeGreaterThan(0);
  });

  it('is one column below the wide breakpoint and widens only inside a min-width media query', () => {
    const decl = declarations(css);
    const columns = decl.filter((d) => d.property === 'grid-template-columns');
    for (const d of columns.filter((c) => c.atRule === '')) expect(d.value).toBe('minmax(0, 1fr)');
    const wider = columns.filter((c) => c.atRule !== '');
    expect(wider.length).toBeGreaterThan(0);
    for (const d of wider) expect(d.atRule).toMatch(/^@media \(min-width: \d+px\)$/);
  });

  it('gives every button, select and menu item a target of at least 44 px', () => {
    const decl = declarations(css);
    for (const selector of ['select, .button', '.menu-item']) {
      const rules = decl.filter((d) => d.selector === selector);
      expect(px(rules.find((d) => d.property === 'min-height')?.value ?? ''), `${selector} min-height`).toBeGreaterThanOrEqual(44);
      expect(px(rules.find((d) => d.property === 'min-width')?.value ?? ''), `${selector} min-width`).toBeGreaterThanOrEqual(44);
    }
  });

  it('sets controls to at least 16 px so iOS does not zoom', () => {
    const decl = declarations(css);
    for (const selector of ['select, .button', '.menu-item']) {
      const size = decl.filter((d) => d.selector === selector && d.property === 'font-size').at(-1)?.value ?? '';
      expect(px(size), selector).toBeGreaterThanOrEqual(16);
    }
    expect(decl.find((d) => d.selector === 'body' && d.property === 'font')?.value).toMatch(/^1rem\b/);
  });

  it('supports light and dark mode', () => {
    expect(css).toMatch(/color-scheme:\s*light dark/);
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\)/);
    expect(html).toMatch(/<meta name="color-scheme" content="light dark">/);
  });

  it('respects the safe areas, at the bottom menu above all', () => {
    const menu = declarations(css).filter((d) => d.selector === '.menu');
    expect(menu.find((d) => d.property === 'padding-bottom')?.value).toContain('env(safe-area-inset-bottom)');
    expect(css).toContain('env(safe-area-inset-left)');
    expect(css).toContain('env(safe-area-inset-right)');
    expect(css).toContain('env(safe-area-inset-top)');
  });

  it('keeps content inside 360 px: border-box, wrapping text, shrinkable cards and cells', () => {
    const decl = declarations(css);
    expect(decl.some((d) => d.property === 'box-sizing' && d.value === 'border-box')).toBe(true);
    expect(decl.find((d) => d.selector === 'body' && d.property === 'overflow-wrap')?.value).toBe('anywhere');
    expect(decl.find((d) => d.selector === '.card' && d.property === 'min-width')?.value).toBe('0');
    expect(decl.find((d) => d.selector === '.fact dd' && d.property === 'min-width')?.value).toBe('0');
    expect(decl.some((d) => d.property === 'overflow-x' || (d.property === 'overflow' && d.value.includes('scroll')))).toBe(false);
  });

  it('has a bottom menu that stays within the screen width', () => {
    const menu = declarations(css).filter((d) => d.selector === '.menu');
    expect(menu.find((d) => d.property === 'position')?.value).toBe('fixed');
    expect(menu.find((d) => d.property === 'bottom')?.value).toBe('0');
    expect(menu.find((d) => d.property === 'left')?.value).toBe('0');
    expect(menu.find((d) => d.property === 'right')?.value).toBe('0');
  });
});

describe('what the built page loads', () => {
  it('loads only its own script and style, nothing inline, nothing from another origin', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.[1]).toContain('src="app.js"');
    expect(scripts[0]?.[2]).toBe('');
    expect(html).not.toMatch(/<style\b/);
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/\son[a-z]+=/);
    const links = [...html.matchAll(/<link\b([^>]*)>/g)].map((m) => m[1]);
    expect(links).toEqual([' rel="stylesheet" href="app.css"']);
    expect(html).not.toMatch(/(?:src|href)="(?:https?:)?\/\//);
    expect(css).not.toMatch(/@import|url\(/);
  });

  it('has no network address of its own besides its relative routes and the sign-in domain from config', () => {
    const urls = js.match(/https?:\/\/[^"'`\s)]+/g) ?? [];
    // Only the W3C namespace strings some DOM code carries and the Cognito issuer prefix.
    for (const url of urls) expect(url, url).toMatch(/^https:\/\/cognito-idp\.eu-central-1\.amazonaws\.com\/|^https?:\/\/www\.w3\.org\//);
  });

  it('writes exactly five files (the page, its same-origin service worker and the third-party licences) and no source map', () => {
    expect(readdirSync(out).sort()).toEqual(['app.css', 'app.js', 'index.html', 'licenses.txt', 'sw.js']);
  });

  it('registers only its own service worker, which caches the shell and nothing else', () => {
    expect(js).toContain('serviceWorker.register("sw.js")');
    const sw = readFileSync(join(out, 'sw.js'), 'utf8');
    expect(sw).not.toMatch(/https?:\/\//);
    expect(sw).not.toMatch(/importScripts/);
    // Only the shell files and config.json are named; no API, config, token or photo path.
    expect(sw).toContain('app.css');
    expect(sw).toContain('config.json');
    expect(sw).not.toMatch(/\/admin\/|oauth2|localStorage|sessionStorage|token/i);
    expect(sw).toContain('ignoreSearch');
  });

  it('is allowed by the content security policy of the hosting: a same-origin worker, the photo bucket for the upload', () => {
    const hosting = readFileSync(join(ADMIN_DIR, '..', 'infra', 'src', 'admin-site.ts'), 'utf8');
    expect(hosting).toContain(`"worker-src 'self'"`);
    expect(hosting).toMatch(/connect-src 'self' \$\{REGIONAL_API_ORIGIN\} \$\{cognitoOrigin\} \$\{photoBucketOrigin\}/);
    expect(hosting).toContain('img-src \'self\' data: blob:');
  });

  it('has no typed-text control in the page except the tutorial step texts (ADR 0092) and the coffee form (ADR 0118 point 9) and the contributor code (ADR 0069 point 4) and a list title and blurb (ADR 0084)', () => {
    expect(html).not.toMatch(/<(input|textarea)\b|contenteditable/i);
    expect(js).not.toMatch(/createElement\(["'](?:input|textarea)/);
    // The <textarea> of the Tutorials view is named in that one source file only.
    const sources = readdirSync(join(ADMIN_DIR, 'src'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts'))
      .map((f) => `src/${f}`)
      .sort();
    expect(sources.filter((f) => /['"]textarea['"]/.test(readFileSync(join(ADMIN_DIR, f), 'utf8')))).toEqual(['src/views/tutorials.ts']);
    expect(sources.filter((f) => /type: ?['"](?:text|search|number|email|tel|url|password)['"]/.test(readFileSync(join(ADMIN_DIR, f), 'utf8')))).toEqual(['src/views/coffee-form.ts', 'src/views/contributors.ts', 'src/views/list-fields.ts']);
    // The Lists view types a title and a blurb (operator text, ADR 0084), nothing else.
    expect([...readFileSync(join(ADMIN_DIR, 'src/views/list-fields.ts'), 'utf8').matchAll(/el\('input', \{[^}]*name: '(\w+)'/g)].map((m) => m[1])).toEqual(['title', 'blurb']);
    // Its three typed inputs: the barcode, the coffee name and a new maker's name.
    expect([...readFileSync(join(ADMIN_DIR, 'src/views/coffee-form.ts'), 'utf8').matchAll(/el\('input', \{[^}]*name: '(\w+)'/g)].map((m) => m[1])).toEqual(['barcode', 'name', 'new_maker']);
    // And the contributor code of the Contributors view, an id of a fixed pattern.
    expect([...readFileSync(join(ADMIN_DIR, 'src/views/contributors.ts'), 'utf8').matchAll(/el\('input', \{[^}]*name: '(\w+)'/g)].map((m) => m[1])).toEqual(['contributor_code']);
    // The other input is the camera: a file input (ADR 0088 point 3), made with a fixed type.
    expect(js).toMatch(/\{type:"file",accept:"image\/\*",capture:"environment"/);
    expect(js.match(/type:"text"/g)).toHaveLength(6);
    expect(js).not.toMatch(/type:"(?:search|number|email|tel|url|password)"/);
    expect(js).not.toMatch(/\.\.\.\{type:/);
  });
});

describe('Find my shop (ADR 0088 addendum 5, M11-T35)', () => {
  it('is bundled: the same-origin route, the fixed credit line, no map or tile host, the CSP unchanged', () => {
    expect(js).toContain('/admin/nearby_shops');
    expect(js).toContain('lat_milli');
    expect(js).toMatch(/(?:\\x[aA]9|\u00a9) OpenStreetMap contributors/);
    expect(js).not.toMatch(/overpass|tile\.openstreetmap|nominatim/i);
    const hosting = readFileSync(join(ADMIN_DIR, '..', 'infra', 'src', 'admin-site.ts'), 'utf8');
    expect(hosting).toMatch(/connect-src 'self' \$\{REGIONAL_API_ORIGIN\} \$\{cognitoOrigin\} \$\{photoBucketOrigin\}/);
    expect(hosting).toContain('geolocation=(self)');
  });
});

describe('the barcode decoder (ADR 0088 addendum 3 and 4)', () => {
  it('is bundled into app.js: the ZXing UPC/EAN reader is in the file, nothing is loaded for it', () => {
    // The reader's format tables survive minification as string literals.
    expect(js).toContain('EAN_13');
    expect(js).toContain('UPC_A');
    expect(js).toContain('BarcodeDetector');
    expect(js).not.toMatch(/\bimport\s*\(/);
    expect(js).not.toMatch(/importScripts|WebAssembly|\.wasm/);
    expect(readdirSync(out).filter((f) => f.endsWith('.wasm'))).toEqual([]);
  });

  it('ships the licence texts of the bundled code', () => {
    const text = readFileSync(join(out, 'licenses.txt'), 'utf8');
    expect(text).toContain('@zxing/library');
    expect(text).toContain('Apache License');
    expect(text).toContain('ts-custom-error');
    expect(text).toMatch(/MIT|Permission is hereby granted/);
  });

  it('adds no network address, no live camera stream and no CDN', () => {
    expect(js).not.toMatch(/getUserMedia|mediaDevices/);
    expect(js).not.toMatch(/jsdelivr|unpkg|cdnjs/i);
    const urls = js.match(/https?:\/\/[^"'`\s)]+/g) ?? [];
    expect(urls.filter((u) => !u.startsWith('https://cognito-idp.eu-central-1.amazonaws.com/') && !u.startsWith('http://www.w3.org/') && !u.startsWith('https://www.w3.org/'))).toEqual([]);
  });

  it('leaves the content security policy of the hosting as it was: script-src self only, no wasm keyword', () => {
    const hosting = readFileSync(join(ADMIN_DIR, '..', 'infra', 'src', 'admin-site.ts'), 'utf8');
    expect(hosting).toContain("script-src 'self'");
    expect(hosting).not.toMatch(/wasm-unsafe-eval|unsafe-eval|unsafe-inline/);
  });

  it('pins the decoder exactly (the lockfile fixes the rest), under a permissive licence', () => {
    const pkg = JSON.parse(readFileSync(join(ADMIN_DIR, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    expect(pkg.dependencies).toEqual({ '@zxing/library': '0.23.0' });
    const lock = JSON.parse(readFileSync(join(ADMIN_DIR, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string; license?: string }> };
    expect(lock.packages['node_modules/@zxing/library']).toMatchObject({ version: '0.23.0', license: 'Apache-2.0' });
  });
});

describe('the sources', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : [path];
    });

  it('never use markup-inserting APIs or eval; text goes in through textContent or text nodes', () => {
    for (const file of files(join(ADMIN_DIR, 'src')).filter((f) => f.endsWith('.ts'))) {
      const text = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '');
      expect(text, file).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(|createContextualFragment|DOMParser/);
      expect(text, file).not.toMatch(/localStorage/);
    }
  });

  it('do not import anything from node_modules at run time', () => {
    for (const file of files(join(ADMIN_DIR, 'src')).filter((f) => f.endsWith('.ts'))) {
      const imports = [...readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '');
      // The one dependency: the ZXing UPC/EAN reader, bundled by the build (ADR 0088 addendum 4).
      for (const spec of imports) expect(spec.startsWith('.') || spec.startsWith('@zxing/library/cjs/core/'), `${file}: ${spec}`).toBe(true);
    }
  });
});

describe('the Tutorials view in the built page (M10-T19, M10-T20)', () => {
  it('is bundled with its routes and no markup API, and loads nothing external', () => {
    for (const route of ['/admin/tutorials/', '/publication/dry_run', '/hero_photo', '/admin/photos/']) expect(js, route).toContain(route);
    expect(js).not.toMatch(/localStorage|indexedDB\.open/);
  });

  it('runs the one shared checker and its rules file (no second list of rules on the page)', () => {
    // The rules file's words are in the bundle (they come from the file); the page's sources hold no word list of their own.
    expect(js).toContain('safety_word_missing');
    const sources = ['src/tutorials/model.ts', 'src/tutorials/rules.ts', 'src/views/tutorials.ts', 'src/api.ts'].map((f) => readFileSync(join(ADMIN_DIR, f), 'utf8')).join('\n');
    for (const needle of ['heiß', 'dampf', 'Sekunden', 'zwanzig', 'forbidden_patterns', 'max_length: 160', '160;', '<= 160']) expect(sources, needle).not.toContain(needle);
    expect(sources).toContain('tutorial-check.mjs');
    expect(sources).toContain('tutorial-rules.v1.json');
  });

  it('leaves the content security policy of the hosting as it was (the photo bucket is already allowed for the upload)', () => {
    const hosting = readFileSync(join(ADMIN_DIR, '..', 'infra', 'src', 'admin-site.ts'), 'utf8');
    expect(hosting).toMatch(/connect-src 'self' \$\{REGIONAL_API_ORIGIN\} \$\{cognitoOrigin\} \$\{photoBucketOrigin\}/);
    expect(hosting).toContain("img-src 'self' data: blob:");
    expect(hosting).toContain(`"worker-src 'self'"`);
  });
});
