export const dynamic = 'force-dynamic';

export function GET() {
  const now = Date.now();
  return Response.json([
    { id: 'mug', name: 'Mug', price: 12, stock: 40 + (now % 7) },
    { id: 'tee', name: 'Tee', price: 25, stock: 15 + (now % 5) },
    { id: 'cap', name: 'Cap', price: 18, stock: 8 + (now % 3) }
  ]);
}
