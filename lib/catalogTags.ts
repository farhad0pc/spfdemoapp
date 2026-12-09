import type { InventoryCatalogItem } from '@/types/requisition';

export type IkeaFilterMode = 'ALL' | 'IKEA_ONLY' | 'NON_IKEA';

export type CatalogItemLike = Pick<
  InventoryCatalogItem,
  'legacy_code' | 'brand_model' | 'supplier_name'
>;

/**
 * Deterministically identifies whether a catalog record belongs to the IKEA brand
 * orthogonally to its physical category, without requiring any SQL schema changes.
 *
 * Matches when:
 * - `legacy_code` starts with `IKEA` (case-insensitive)
 * - `brand_model` contains `IKEA` (case-insensitive)
 * - `supplier_name` contains `IKEA` (case-insensitive)
 */
export function isIkeaCatalogItem(
  item: Partial<CatalogItemLike> | null | undefined
): boolean {
  if (!item) return false;
  const legacy = (item.legacy_code || '').trim().toUpperCase();
  if (legacy.startsWith('IKEA')) return true;

  const brand = (item.brand_model || '').trim().toUpperCase();
  if (brand.includes('IKEA')) return true;

  const supplier = (item.supplier_name || '').trim().toUpperCase();
  if (supplier.includes('IKEA')) return true;

  return false;
}

/**
 * Computes the next sequential `IKEA-XXX` SKU (zero-padded to at least 3 digits)
 * by scanning existing `legacy_code` values matching `/^IKEA-(\d+)$/i`.
 */
export function computeNextIkeaSku(
  items: Array<{ legacy_code?: string | null } | string | null | undefined>
): string {
  let maxNum = 0;
  for (const entry of items) {
    const rawCode =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object'
        ? entry.legacy_code || ''
        : '';
    const match = rawCode.trim().match(/^IKEA-(\d+)$/i);
    if (!match) continue;
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > maxNum) {
      maxNum = parsed;
    }
  }
  return `IKEA-${String(maxNum + 1).padStart(3, '0')}`;
}
