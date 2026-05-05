import type { Metadata } from 'next';
import { Inter, Space_Grotesk } from 'next/font/google';
import { FirebaseProvider } from '@/components/FirebaseProvider';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
});

const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-display',
});

export const metadata: Metadata = {
  title: 'JobTrust: AI Fraud & Company Investigator',
  description: 'AI-powered verification tool to search for company details and detect recruitment frauds.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${spaceGrotesk.variable}`}>
      <body className="antialiased font-sans" suppressHydrationWarning>
        <FirebaseProvider>
          {children}
        </FirebaseProvider>
      </body>
    </html>
  );
}
