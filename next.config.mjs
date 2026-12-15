// Next.js 16 config. Read node_modules/next/dist/docs/ before changing (see AGENTS.md).
// - /api/v1/* is proxied to the NestJS backend so the browser stays same-origin
//   (the refresh cookie is SameSite=Strict on path /api/v1/auth, and CSP connect-src is 'self').
// - The Content-Security-Policy itself is set per request in proxy.js (it carries a nonce);
//   the static security headers below apply to every response.

const API_ORIGIN = (process.env.API_ORIGIN ?? 'http://localhost:4000').replace(/\/+$/, '');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API_ORIGIN}/api/v1/:path*` }];
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
