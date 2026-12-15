import './globals.css';
import StoreProvider from '@/components/StoreProvider';
import Shell from '@/components/Shell';
import { connection } from 'next/server';

export const metadata = { title: 'Kafala & workforce dashboard', description: 'Workforce, Kafala and installment records' };

export default async function RootLayout({ children }) {
  // Render per request so Next.js can put the CSP nonce from proxy.js on its scripts.
  await connection();
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap" />
      </head>
      <body><StoreProvider><Shell>{children}</Shell></StoreProvider></body>
    </html>
  );
}
