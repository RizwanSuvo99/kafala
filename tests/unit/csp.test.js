import { describe, expect, it } from 'vitest';
import { buildCsp } from '../../proxy.js';

const directives = (csp) => Object.fromEntries(csp.split('; ').map((d) => { const [k, ...v] = d.split(' '); return [k, v]; }));

describe('Content-Security-Policy', () => {
  it('production policy: nonce scripts only, images incl. data:/blob:, Google Fonts', () => {
    const d = directives(buildCsp('abc', false));
    expect(d['script-src']).toEqual(["'self'", "'nonce-abc'", "'strict-dynamic'"]);
    expect(d['img-src']).toEqual(["'self'", 'data:', 'blob:']);
    expect(d['style-src']).toEqual(["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com']);
    expect(d['font-src']).toEqual(["'self'", 'https://fonts.gstatic.com']);
    expect(d['connect-src']).toEqual(["'self'"]);
    expect(d['default-src']).toEqual(["'self'"]);
    expect(d['frame-ancestors']).toEqual(["'none'"]);
    expect(d['base-uri']).toEqual(["'self'"]);
    expect(d['form-action']).toEqual(["'self'"]);
  });

  it("development adds only 'unsafe-eval' to script-src", () => {
    expect(directives(buildCsp('abc', true))['script-src']).toContain("'unsafe-eval'");
    expect(directives(buildCsp('abc', false))['script-src']).not.toContain("'unsafe-eval'");
  });
});
