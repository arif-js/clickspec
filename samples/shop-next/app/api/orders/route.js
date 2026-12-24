export const dynamic = 'force-dynamic';

let counter = 1000;

export async function POST(request) {
  const body = await request.json();
  counter += 1;
  return Response.json({ number: counter, items: body.items, at: new Date().toISOString() });
}
