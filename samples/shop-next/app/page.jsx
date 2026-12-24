'use client';
import { useEffect, useState } from 'react';
import { useCart } from './cart-context';

export default function Home() {
  const [products, setProducts] = useState([]);
  const { add } = useCart();
  useEffect(() => {
    fetch('/api/products')
      .then((r) => r.json())
      .then(setProducts);
  }, []);
  return (
    <main>
      <h1>Products</h1>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {products.map((p) => (
          <div key={p.id} style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 12 }}>
            <h2 style={{ fontSize: 16, margin: 0 }}>{p.name}</h2>
            <p>${p.price.toFixed(2)}</p>
            <p style={{ color: '#6b7280', fontSize: 12 }}>In stock: {p.stock}</p>
            <button type="button" onClick={() => add(p)} aria-label={`Add ${p.name} to cart`} style={{ background: '#059669', color: '#fff', border: 0, padding: '6px 12px', borderRadius: 6 }}>
              Add to cart
            </button>
          </div>
        ))}
      </div>
    </main>
  );
}
