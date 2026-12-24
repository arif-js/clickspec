import Link from 'next/link';
import { CartProvider, CartLink } from './cart-context';

export const metadata = { title: 'Shop sample' };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 640, margin: '32px auto', color: '#111827' }}>
        <CartProvider>
          <header style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
            <Link href="/">Shop</Link>
            <CartLink />
          </header>
          {children}
        </CartProvider>
      </body>
    </html>
  );
}
