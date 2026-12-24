'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

function Thanks() {
  const params = useSearchParams();
  return (
    <main>
      <h1>Thank you</h1>
      <p>Order number {params.get('order')}</p>
      <Link href="/">Continue shopping</Link>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Thanks />
    </Suspense>
  );
}
