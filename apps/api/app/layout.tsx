import type { ReactNode } from 'react';

export const metadata = {
  title: 'MooMoo',
  description: 'Trợ lý AI đặt món theo nhóm và chia bill',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0 }}>{children}</body>
    </html>
  );
}
