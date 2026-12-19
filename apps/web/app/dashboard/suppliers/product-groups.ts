export function groupSupplyProducts<T extends { category?: string | null; series?: string }>(
  products: T[],
) {
  const groups = new Map<string, { title: string; products: T[] }>();
  for (const product of products) {
    const title = product.series?.trim() || '';
    const key = title ? JSON.stringify([product.category ?? '', title]) : '';
    const group = groups.get(key);
    if (group) group.products.push(product);
    else groups.set(key, { title, products: [product] });
  }
  return [...groups];
}
