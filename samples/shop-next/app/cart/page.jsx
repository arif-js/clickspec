'use client';
import { useRouter } from 'next/navigation';
import { useCart } from '../cart-context';

export default function CartPage() {
  const { items, setQty, clear } = useCart();
  const router = useRouter();
  const list = Object.values(items);
  const total = list.reduce((n, i) => n + i.qty * i.price, 0);
  const checkout = async () => {
    const orderId = `ord-${Math.random().toString(36).slice(2, 10)}`;
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId, items: list.map((i) => ({ id: i.id, qty: i.qty })) })
    });
    const data = await res.json();
    clear();
    router.push(`/thanks?order=${data.number}`);
  };
  return (
    <main>
      <h1>Your cart</h1>
      {list.map((i) => (
        <div key={i.id} style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
          <label>
            Quantity for {i.name}{' '}
            <input type="number" min="1" value={i.qty} onChange={(e) => setQty(i.id, Number(e.target.value))} style={{ width: 60 }} />
          </label>
        </div>
      ))}
      <p>Total: ${total.toFixed(2)}</p>
      <button type="button" onClick={checkout} disabled={!list.length} style={{ background: '#2563eb', color: '#fff', border: 0, padding: '8px 14px', borderRadius: 6 }}>
        Checkout
      </button>
    </main>
  );
}
