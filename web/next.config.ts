import type { NextConfig } from 'next';

const securityHeaders=[
  {key:'Content-Security-Policy',value:"default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; manifest-src 'self'; worker-src 'self' blob:"},
  {key:'X-Content-Type-Options',value:'nosniff'},
  {key:'Referrer-Policy',value:'strict-origin-when-cross-origin'},
  {key:'Permissions-Policy',value:'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()'},
  {key:'X-Frame-Options',value:'DENY'}
];

const nextConfig: NextConfig = {async headers(){return[
  {source:'/_next/static/:path*',headers:[{key:'Cache-Control',value:'public, max-age=31536000, immutable'}]},
  {source:'/:path*',headers:securityHeaders}
]}};

export default nextConfig;
