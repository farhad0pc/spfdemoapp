'use client';

import React, { useMemo, useState } from 'react';
import { DepotStockBalance } from '@/types/requisition';
import { DICTIONARY, formatNumber } from '@/lib/i18n';
import { getCategoryDisplayLabel } from '@/lib/depotCategories';

export type PieMetricMode = 'ON_HAND' | 'SKUS';

const CATEGORY_PALETTE = [
  '#2563eb', // Blue 600
  '#10b981', // Emerald 500
  '#f59e0b', // Amber 500
  '#8b5cf6', // Violet 500
  '#ec4899', // Pink 500
  '#06b6d4', // Cyan 500
  '#ef4444', // Red 500
  '#84cc16', // Lime 500
  '#f97316', // Orange 500
  '#6366f1', // Indigo 500
  '#14b8a6', // Teal 500
  '#a855f7', // Purple 500
  '#eab308', // Yellow 500
  '#3b82f6', // Blue 500
];

function getCategoryColor(index: number): string {
  if (index < CATEGORY_PALETTE.length) {
    return CATEGORY_PALETTE[index];
  }
  const hue = Math.round((index * 137.508) % 360);
  return `hsl(${hue}, 72%, 52%)`;
}

function polarToCartesian(
  cx: number,
  cy: number,
  r: number,
  angleDeg: number
): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeDonutArc(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number
): string {
  const outerStart = polarToCartesian(cx, cy, outerR, startAngle);
  const outerEnd = polarToCartesian(cx, cy, outerR, endAngle);
  const innerEnd = polarToCartesian(cx, cy, innerR, endAngle);
  const innerStart = polarToCartesian(cx, cy, innerR, startAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;

  return [
    `M ${outerStart.x.toFixed(3)} ${outerStart.y.toFixed(3)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${outerEnd.x.toFixed(3)} ${outerEnd.y.toFixed(3)}`,
    `L ${innerEnd.x.toFixed(3)} ${innerEnd.y.toFixed(3)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${innerStart.x.toFixed(3)} ${innerStart.y.toFixed(3)}`,
    'Z',
  ].join(' ');
}

interface CategoryDatum {
  category: string;
  displayLabel: string;
  onHand: number;
  skuCount: number;
  color: string;
}

interface DepotCategoryPieChartProps {
  balances: DepotStockBalance[];
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  lang: 'tr' | 'en';
}

export default function DepotCategoryPieChart({
  balances,
  selectedCategory,
  onSelectCategory,
  lang,
}: DepotCategoryPieChartProps) {
  const t = DICTIONARY[lang].depot;
  const [preferredMetric, setPreferredMetric] =
    useState<PieMetricMode>('ON_HAND');
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);

  const { categories, totalOnHand, totalSkus } = useMemo(() => {
    const map = new Map<
      string,
      { category: string; onHand: number; skuCount: number }
    >();

    balances.forEach((b) => {
      const cat = b.catalog_item?.category?.trim() || t.pieUncategorized;
      const qty = Math.max(0, Number(b.quantity_on_hand || 0));
      const prev = map.get(cat) || {
        category: cat,
        onHand: 0,
        skuCount: 0,
      };
      prev.onHand += qty;
      prev.skuCount += 1;
      map.set(cat, prev);
    });

    const sorted = Array.from(map.values()).sort((a, b) => {
      if (b.onHand !== a.onHand) return b.onHand - a.onHand;
      if (b.skuCount !== a.skuCount) return b.skuCount - a.skuCount;
      return a.category.localeCompare(b.category, lang);
    });

    const colored: CategoryDatum[] = sorted.map((item, idx) => ({
      ...item,
      displayLabel:
        item.category === t.pieUncategorized
          ? t.pieUncategorized
          : getCategoryDisplayLabel(item.category, lang) || item.category,
      color: getCategoryColor(idx),
    }));

    const sumOnHand = colored.reduce((acc, item) => acc + item.onHand, 0);
    const sumSkus = colored.reduce((acc, item) => acc + item.skuCount, 0);

    return {
      categories: colored,
      totalOnHand: sumOnHand,
      totalSkus: sumSkus,
    };
  }, [balances, lang, t.pieUncategorized]);

  const isZeroOnHandFallback = totalOnHand <= 0;
  const activeMetric: PieMetricMode = isZeroOnHandFallback
    ? 'SKUS'
    : preferredMetric;

  const slices = useMemo(() => {
    const relevant = categories.filter((c) =>
      activeMetric === 'ON_HAND' ? c.onHand > 0 : c.skuCount > 0
    );
    const total = relevant.reduce(
      (acc, c) => acc + (activeMetric === 'ON_HAND' ? c.onHand : c.skuCount),
      0
    );

    if (total <= 0) return [];

    let cursorAngle = 0;
    return relevant.map((c) => {
      const val = activeMetric === 'ON_HAND' ? c.onHand : c.skuCount;
      const pct = (val / total) * 100;
      const sweep = (val / total) * 360;
      const startAngle = cursorAngle;
      const endAngle = cursorAngle + sweep;
      cursorAngle = endAngle;
      return {
        ...c,
        value: val,
        pct,
        startAngle,
        endAngle,
      };
    });
  }, [categories, activeMetric]);

  const totalValue = activeMetric === 'ON_HAND' ? totalOnHand : totalSkus;
  const activeSlice = useMemo(() => {
    if (hoveredCategory) {
      return slices.find((s) => s.category === hoveredCategory) || null;
    }
    if (selectedCategory !== 'ALL') {
      return slices.find((s) => s.category === selectedCategory) || null;
    }
    return null;
  }, [hoveredCategory, selectedCategory, slices]);

  const handleSliceClick = (category: string) => {
    if (selectedCategory === category) {
      onSelectCategory('ALL');
    } else {
      onSelectCategory(category);
    }
  };

  return (
    <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs h-full flex flex-col justify-between gap-3">
      {/* Header + Metric Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {t.pieTitle}
            </span>
            {selectedCategory !== 'ALL' && (
              <button
                type="button"
                onClick={() => onSelectCategory('ALL')}
                className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-200/70 transition-colors cursor-pointer"
              >
                {t.pieAllCategories} ✕
              </button>
            )}
          </div>
          {isZeroOnHandFallback && totalSkus > 0 && (
            <p className="text-[10px] font-light text-amber-600 dark:text-amber-400 mt-0.5">
              {t.pieZeroFallbackNote}
            </p>
          )}
        </div>

        <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            disabled={isZeroOnHandFallback}
            onClick={() => setPreferredMetric('ON_HAND')}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors ${
              activeMetric === 'ON_HAND'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs cursor-pointer'
                : isZeroOnHandFallback
                ? 'text-slate-400 dark:text-slate-600 cursor-not-allowed opacity-60'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer'
            }`}
          >
            {t.pieMetricOnHand}
          </button>
          <button
            type="button"
            onClick={() => setPreferredMetric('SKUS')}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
              activeMetric === 'SKUS'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {t.pieMetricSkus}
          </button>
        </div>
      </div>

      {/* Interactive Donut + Dynamic Scrollable Category Legend */}
      {slices.length === 0 ? (
        <div className="flex-1 min-h-[160px] flex items-center justify-center text-xs font-light text-slate-400">
          {t.pieEmpty}
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-4 flex-1">
          {/* SVG Donut Chart */}
          <div className="relative w-40 h-40 shrink-0 flex items-center justify-center">
            <svg
              viewBox="0 0 200 200"
              className="w-full h-full overflow-visible"
              role="img"
              aria-label={t.pieTitle}
            >
              {slices.length === 1 ? (
                <circle
                  cx={100}
                  cy={100}
                  r={69}
                  fill="none"
                  stroke={slices[0].color}
                  strokeWidth={30}
                  style={{
                    transform:
                      hoveredCategory === slices[0].category ||
                      selectedCategory === slices[0].category
                        ? 'scale(1.04)'
                        : 'scale(1)',
                    transformOrigin: '100px 100px',
                  }}
                  className="cursor-pointer transition-all duration-150 ease-out"
                  onMouseEnter={() => setHoveredCategory(slices[0].category)}
                  onMouseLeave={() => setHoveredCategory(null)}
                  onClick={() => handleSliceClick(slices[0].category)}
                />
              ) : (
                slices.map((slice) => {
                  const isSelected = selectedCategory === slice.category;
                  const isHovered = hoveredCategory === slice.category;
                  const isDimmed =
                    (selectedCategory !== 'ALL' && !isSelected) ||
                    (hoveredCategory !== null && !isHovered && !isSelected);

                  const pathD = describeDonutArc(
                    100,
                    100,
                    84,
                    54,
                    slice.startAngle,
                    slice.endAngle
                  );

                  return (
                    <path
                      key={slice.category}
                      d={pathD}
                      fill={slice.color}
                      stroke="currentColor"
                      strokeWidth={1.5}
                      style={{
                        transform:
                          isHovered || isSelected ? 'scale(1.045)' : 'scale(1)',
                        transformOrigin: '100px 100px',
                      }}
                      className={`text-white dark:text-[#0f172a] cursor-pointer transition-all duration-150 ease-out ${
                        isDimmed ? 'opacity-40' : 'opacity-100'
                      }`}
                      onMouseEnter={() => setHoveredCategory(slice.category)}
                      onMouseLeave={() => setHoveredCategory(null)}
                      onClick={() => handleSliceClick(slice.category)}
                    />
                  );
                })
              )}
            </svg>

            {/* Center Donut Readout */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6 transition-opacity duration-150 ease-out">
              {activeSlice ? (
                <>
                  <span className="text-base font-bold text-slate-900 dark:text-white leading-none">
                    {activeSlice.pct.toFixed(1)}%
                  </span>
                  <span className="text-[10px] font-light text-slate-500 dark:text-slate-400 truncate max-w-[92px] mt-1">
                    {activeSlice.displayLabel}
                  </span>
                  <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 mt-0.5">
                    {formatNumber(activeSlice.value, lang)}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-lg font-bold text-slate-900 dark:text-white leading-none">
                    {formatNumber(totalValue, lang)}
                  </span>
                  <span className="text-[10px] font-light text-slate-500 dark:text-slate-400 uppercase tracking-wider mt-1">
                    {activeMetric === 'ON_HAND'
                      ? t.pieMetricOnHand
                      : t.pieMetricSkus}
                  </span>
                  <span className="text-[9px] font-light text-slate-400 mt-0.5">
                    {slices.length}{' '}
                    {lang === 'tr' ? 'Kategori' : 'Categories'}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Fixed-Height Reserved Readout Slot + Interactive Category Legend (Zero Layout Shift) */}
          <div className="w-full flex-1 min-w-0 flex flex-col gap-1.5">
            <div className="h-9 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] shrink-0 overflow-hidden transition-all duration-150 ease-out">
              {activeSlice ? (
                <>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0 transition-colors duration-150"
                      style={{ backgroundColor: activeSlice.color }}
                    />
                    <span className="font-bold text-slate-900 dark:text-white truncate">
                      {activeSlice.displayLabel}
                    </span>
                  </div>
                  <span className="font-light text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                    {formatNumber(activeSlice.onHand, lang)}{' '}
                    {lang === 'tr' ? 'adet' : 'units'} · {activeSlice.skuCount}{' '}
                    SKU
                  </span>
                </>
              ) : (
                <>
                  <span className="font-bold text-slate-500 dark:text-slate-400 truncate uppercase text-[10px] tracking-wider">
                    {activeMetric === 'ON_HAND'
                      ? t.pieMetricOnHand
                      : t.pieMetricSkus}
                  </span>
                  <span className="font-light text-slate-400 dark:text-slate-500 shrink-0 tabular-nums text-[10px]">
                    {formatNumber(totalValue, lang)} · {slices.length}{' '}
                    {lang === 'tr' ? 'Kategori' : 'Categories'}
                  </span>
                </>
              )}
            </div>

            <div className="max-h-[138px] overflow-y-auto pr-1 space-y-1">
              {slices.map((slice) => {
                const isSelected = selectedCategory === slice.category;
                const isHovered = hoveredCategory === slice.category;
                return (
                  <button
                    key={`leg-${slice.category}`}
                    type="button"
                    onMouseEnter={() => setHoveredCategory(slice.category)}
                    onMouseLeave={() => setHoveredCategory(null)}
                    onClick={() => handleSliceClick(slice.category)}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg text-[11px] transition-colors duration-150 cursor-pointer text-left ${
                      isSelected
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-bold'
                        : isHovered
                        ? 'bg-slate-100 dark:bg-slate-800/70 text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: slice.color }}
                      />
                      <span className="truncate font-bold">
                        {slice.displayLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 font-light text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>{formatNumber(slice.value, lang)}</span>
                      <span className="text-slate-400 dark:text-slate-500">
                        ({slice.pct.toFixed(0)}%)
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
