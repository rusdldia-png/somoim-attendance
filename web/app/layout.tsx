import {CREW} from './crew-config';
import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: CREW.name+' Web Viewer',
  description: '운영진과 일반회원이 역할에 맞게 중앙 데이터를 조회하는 크루 웹 뷰어',
  applicationName: CREW.name,
  manifest: '/manifest.webmanifest?v=rabbit-20261019',
  appleWebApp: {capable: true, title: CREW.name, statusBarStyle: 'default'},
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
