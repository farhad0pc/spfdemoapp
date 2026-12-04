/**
 * Centralized Depot Category Taxonomy & Contingency Layer (Milestone v3.0.6)
 *
 * Purpose:
 * - Serves as a single source of truth for canonical depot category metadata and symmetric TR/EN labels.
 * - Provides an extensible `aliasOf` / merge contingency mapping so future releases can safely consolidate
 *   legacy or duplicate category strings without breaking live database queries or analytics today.
 * - Never alters or mutates existing live database category values at runtime unless explicitly resolved.
 */

export type DepotCategoryDomain =
  | 'CONSTRUCTION_MATERIALS'
  | 'FURNISHING_AND_EQUIPMENT'
  | 'SHARED';

export interface DepotCategoryDefinition {
  /** Exact canonical category string currently stored in public.inventory_catalog.category */
  key: string;
  labelTr: string;
  labelEn: string;
  domain: DepotCategoryDomain;
  /** Optional target canonical key if this entry is a legacy alias slated for future consolidation */
  aliasOf?: string;
}

export const DEPOT_CATEGORY_REGISTRY: DepotCategoryDefinition[] = [
  {
    key: 'Mekanik & İklimlendirme',
    labelTr: 'Mekanik & İklimlendirme',
    labelEn: 'Mechanical & HVAC',
    domain: 'CONSTRUCTION_MATERIALS',
  },
  {
    key: 'Sıhhi Tesisat & Vitrifiye',
    labelTr: 'Sıhhi Tesisat & Vitrifiye',
    labelEn: 'Plumbing & Sanitaryware',
    domain: 'CONSTRUCTION_MATERIALS',
  },
  {
    key: 'Elektrik & Altyapı',
    labelTr: 'Elektrik & Altyapı',
    labelEn: 'Electrical & Infrastructure',
    domain: 'CONSTRUCTION_MATERIALS',
  },
  {
    key: 'İnce Yapı & Kaplama',
    labelTr: 'İnce Yapı & Kaplama',
    labelEn: 'Finishing & Cladding',
    domain: 'CONSTRUCTION_MATERIALS',
  },
  {
    key: 'Kaba Yapı & Betonarme',
    labelTr: 'Kaba Yapı & Betonarme',
    labelEn: 'Structural & Concrete',
    domain: 'CONSTRUCTION_MATERIALS',
  },
  {
    key: 'Mobilya & İç Mekan',
    labelTr: 'Mobilya & İç Mekan',
    labelEn: 'Furniture & Interiors',
    domain: 'FURNISHING_AND_EQUIPMENT',
  },
  {
    key: 'Beyaz Eşya & Ankastre',
    labelTr: 'Beyaz Eşya & Ankastre',
    labelEn: 'Appliances & Built-Ins',
    domain: 'FURNISHING_AND_EQUIPMENT',
  },
  {
    key: 'Peyzaj & Dış Saha',
    labelTr: 'Peyzaj & Dış Saha',
    labelEn: 'Landscaping & Exterior',
    domain: 'SHARED',
  },
  {
    key: 'Genel Hırdavat & Sarf',
    labelTr: 'Genel Hırdavat & Sarf',
    labelEn: 'General Hardware & Consumables',
    domain: 'SHARED',
  },
];

/**
 * Future Category Merge / Alias Map (Empty/Non-Destructive Contingency Layer).
 * Add normalized lowercase source keys -> canonical category keys here when ready
 * to unify historical synonyms in a future migration.
 */
export const DEPOT_CATEGORY_MERGE_ALIASES: Record<string, string> = {};

const REGISTRY_BY_NORMALIZED_KEY = new Map<string, DepotCategoryDefinition>();
for (const def of DEPOT_CATEGORY_REGISTRY) {
  REGISTRY_BY_NORMALIZED_KEY.set(def.key.toLocaleLowerCase('tr-TR').trim(), def);
  REGISTRY_BY_NORMALIZED_KEY.set(def.labelEn.toLocaleLowerCase('en-US').trim(), def);
}

/**
 * Resolves a raw database category string to its canonical category key if an alias
 * is configured, otherwise returns the original trimmed category untouched.
 */
export function resolveCanonicalCategory(
  rawCategory: string | null | undefined
): string {
  const trimmed = (rawCategory || '').trim();
  if (!trimmed) return '';
  const normalized = trimmed.toLocaleLowerCase('tr-TR');

  const explicitAlias = DEPOT_CATEGORY_MERGE_ALIASES[normalized];
  if (explicitAlias) {
    return explicitAlias;
  }

  const matched = REGISTRY_BY_NORMALIZED_KEY.get(normalized);
  if (matched?.aliasOf) {
    return matched.aliasOf;
  }

  return trimmed;
}

/**
 * Looks up category metadata if registered in DEPOT_CATEGORY_REGISTRY.
 */
export function getCategoryDefinition(
  rawCategory: string | null | undefined
): DepotCategoryDefinition | null {
  const canonical = resolveCanonicalCategory(rawCategory);
  if (!canonical) return null;
  return (
    REGISTRY_BY_NORMALIZED_KEY.get(canonical.toLocaleLowerCase('tr-TR')) || null
  );
}

/**
 * Returns a clean localized display label for known canonical categories while passing
 * through custom or legacy database category strings unchanged.
 */
export function getCategoryDisplayLabel(
  rawCategory: string | null | undefined,
  lang: 'tr' | 'en'
): string {
  const trimmed = (rawCategory || '').trim();
  if (!trimmed) return '';
  const def = getCategoryDefinition(trimmed);
  if (!def) return trimmed;
  return lang === 'tr' ? def.labelTr : def.labelEn;
}

/**
 * Returns all canonical non-alias category definitions, optionally filtered by domain.
 */
export function getCanonicalDepotCategories(
  domain?: DepotCategoryDomain
): DepotCategoryDefinition[] {
  return DEPOT_CATEGORY_REGISTRY.filter(
    (def) => !def.aliasOf && (!domain || def.domain === domain || def.domain === 'SHARED')
  );
}
