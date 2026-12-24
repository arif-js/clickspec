'use client';
import Link from 'next/link';
import { createContext, useContext, useState } from 'react';

const Cart = createContext(null);

export function CartProvider({ children }) {
  const [items, setItems] = useState({});
  const add = (p) => setItems((cur) => ({ ...cur, [p.id]: { ...p, qty: (cur[p.id]?.qty ?? 0) + 1 } }));
  const setQty = (id, qty) => setItems((cur) => ({ ...cur, [id]: { ...cur[id], qty } }));
  const clear = () => setItems({});
  return <Cart.Provider value={{ items, add, setQty, clear }}>{children}</Cart.Provider>;
}

export function useCart() {
  return useContext(Cart);
}

export function CartLink() {
  const { items } = useCart();
  const count = Object.values(items).reduce((n, i) => n + i.qty, 0);
  return (
    <Link href="/cart" aria-label="Cart">
      Cart <span data-testid="cart-count">{count}</span>
    </Link>
  );
}
