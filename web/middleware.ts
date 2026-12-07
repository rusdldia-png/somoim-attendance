import {NextResponse} from 'next/server';
import type {NextRequest} from 'next/server';

const SECURITY_HEADERS={
  'Content-Security-Policy':"default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; manifest-src 'self'; worker-src 'self' blob:",
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'strict-origin-when-cross-origin',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Frame-Options':'DENY'
} as const;

export function middleware(_request:NextRequest){
  const url=new URL(_request.url),legacyPath=['/','/staff','/staff/'].includes(url.pathname);
  if(legacyPath)url.pathname='/member';
  const response=legacyPath?NextResponse.redirect(url,307):NextResponse.next();
  for(const [key,value] of Object.entries(SECURITY_HEADERS))response.headers.set(key,value);
  return response;
}

export const config={matcher:['/((?!_next/static|_next/image|favicon.ico).*)']};
