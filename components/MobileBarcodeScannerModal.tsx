'use client';

/* eslint-disable @next/next/no-img-element */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  AlertTriangle,
  ImagePlus,
  Info,
  Pause,
  Play,
  RefreshCw,
  Smartphone,
  SwitchCamera,
  Trash2,
} from 'lucide-react';
import type {
  BarcodeWorkerDecodeRequest,
  BarcodeWorkerDecodeResponse,
  DecodedBarcodeSymbol,
  WorkerPassMode,
} from '@/workers/barcodeDecoder.worker';
import { computeCenterRoi } from '@/lib/barcodePreprocess';
import {
  InventoryCatalogItem,
  DepotStockBalance,
  AssetRegisterItem,
  DepotTransaction,
  PackagingUnitType,
  PortfolioProject,
  DepotLocation,
  RoleTier,
  MediaSourceType,
} from '@/types/requisition';
import { supabase } from '@/lib/supabaseClient';
import { DICTIONARY } from '@/lib/i18n';
import { generateQrMatrix, generateQrPathD } from '@/lib/qrSvg';
import AttributesEditor from '@/components/AttributesEditor';
import WebcamCaptureModal from '@/components/WebcamCaptureModal';
import CategoryCombobox from '@/components/CategoryCombobox';
import {
  compressImageToWebP,
  CompressedImageResult,
  formatBytesLabel,
} from '@/lib/imageCompression';
import { useCurrency } from '@/lib/currencyContext';
import {
  convertCurrencyFromGbp,
  convertCurrencyToGbp,
  formatCurrencyAmount,
  normalizeDisplayCurrency,
} from '@/lib/fxRates';
import { computeNextIkeaSku } from '@/lib/catalogTags';
import {
  BarcodeClassification,
  TURKISH_BRAND_QUICK_DIRECTORY,
  classifyBarcodeCode,
  isEligibleBarcodeForLookup,
  normalizeBarcode,
  parseIkeaBarcode,
  resolveGs1TurkeyPrefix,
  unwrapGtin14ToEan13,
} from '@/lib/gs1TurkeyBrands';
import { canEditDepotStock } from '@/lib/rbac';

const CONTROL_CLASS =
  'w-full min-h-[44px] h-11 sm:h-10 px-3.5 py-2 rounded-xl text-xs font-light border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500';

const MAX_STAGED_BARCODES = 5;
const PREFERRED_CAMERA_STORAGE_KEY = 'caesar_preferred_camera_id';
const REMOTE_SCAN_COOLDOWN_MS = 2500;

function isTurkishGs1Barcode(rawCode: string): boolean {
  return resolveGs1TurkeyPrefix(rawCode).isTurkishGs1;
}

export interface RemoteScanBridgeSession {
  channelId: string;
  hostEmail?: string;
  pairingCode?: string;
}

interface DesktopBridgeSessionState {
  token: string;
  channelId: string;
  pairingCode: string;
  pairUrl: string;
  expiresAt: string;
}

export type StagedBarcodeStatus =
  | 'CHECKING'
  | 'INVENTORY_MATCH'
  | 'PUBLIC_MATCH'
  | 'UNLISTED';

export interface IkeaPreviewMetadata {
  articleNumber: string;
  rawArticle: string;
  seriesName?: string;
  typeName?: string;
  measurements?: string;
  colorVariant?: string;
  supplierId?: string;
  productionWeek?: string;
  isCarton: boolean;
  localeSource?: string;
  productUrl?: string;
  imageUrl?: string;
}

export interface StagedBarcodeEntry {
  code: string;
  format: string;
  status: StagedBarcodeStatus;
  classification?: BarcodeClassification;
  inventoryItem?: InventoryCatalogItem;
  inventoryAsset?: AssetRegisterItem;
  publicSuggestion?: {
    name?: string;
    brand?: string;
    specification?: string;
    source?: string;
    categoryHint?: string;
    imageUrl?: string;
  };
  ikeaMetadata?: IkeaPreviewMetadata | null;
  suggestedDomain?: 'CONSTRUCTION_MATERIALS' | 'FURNISHING_AND_EQUIPMENT';
  gs1CountryCode?: string | null;
  isTurkishGs1?: boolean;
  skippedExternalReason?: 'URL_OR_NON_GTIN';
  detectedAt: number;
}

/**
 * Client-side mirror of the URL / Non-GTIN guard (allows IKEA 8/14/18-digit & XXX.XXX.XX).
 */
function isEligibleForExternalLookup(rawCode: string): boolean {
  return isEligibleBarcodeForLookup(rawCode);
}

/**
 * Smart default selection priority for new barcodes:
 * Strongly prefers 1D retail/industrial product codes (EAN-13, UPC-A, EAN-8, Code-128,
 * numeric 8-14 digit GTINs) over QR_CODE / URL payloads.
 */
function getNewBarcodePriorityScore(entry: StagedBarcodeEntry): number {
  const fmt = entry.format.toLowerCase();
  const code = entry.code.trim();
  const lowerCode = code.toLowerCase();
  const isUrl =
    lowerCode.startsWith('http://') ||
    lowerCode.startsWith('https://') ||
    lowerCode.startsWith('www.') ||
    lowerCode.includes('://');

  if (isUrl) return 0;

  let score = 0;
  if (entry.status === 'PUBLIC_MATCH') score += 40;
  if (/^\d{13}$/.test(code)) score += 100;
  else if (/^\d{8,14}$/.test(code)) score += 90;

  if (fmt.includes('ean_13') || fmt.includes('ean-13')) score += 60;
  else if (fmt.includes('upc_a') || fmt.includes('upc-a')) score += 55;
  else if (fmt.includes('ean_8') || fmt.includes('upc_e')) score += 50;
  else if (
    fmt.includes('code_128') ||
    fmt.includes('code_39') ||
    fmt.includes('itf')
  )
    score += 45;
  else if (fmt === 'manual') score += 35;
  else if (fmt.includes('qr') || fmt.includes('data_matrix')) score += 10;

  return score;
}

function formatBarcodeTypeLabel(format: string): string {
  const clean = format.replace(/_/g, '-').toUpperCase();
  return clean || 'BARCODE';
}

interface MobileBarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeDepotId?: string;
  catalogItems: InventoryCatalogItem[];
  stockBalances: DepotStockBalance[];
  assetRegister: AssetRegisterItem[];
  portfolioProjects?: PortfolioProject[];
  depotLocations?: DepotLocation[];
  currentRole?: RoleTier;
  lang: 'tr' | 'en';
  remoteBridge?: RemoteScanBridgeSession | null;
  onQuickAction?: (
    item: InventoryCatalogItem,
    action: 'INBOUND' | 'OUTBOUND' | 'REGISTER_ASSET',
    asset?: AssetRegisterItem
  ) => void;
  onViewExistingItem?: (item: InventoryCatalogItem) => void;
  onItemRegistered?: (
    newCatalogItem: InventoryCatalogItem,
    newBalance: DepotStockBalance,
    newTx?: DepotTransaction | null,
    newAsset?: AssetRegisterItem | null
  ) => void;
  onCatalogRefresh?: () => Promise<void> | void;
  onShowToast?: (message: string, subMessage?: string) => void;
}

export default function MobileBarcodeScannerModal({
  isOpen,
  onClose,
  activeDepotId = 'DEPOT-PRJ02-MAIN',
  catalogItems,
  stockBalances,
  assetRegister,
  portfolioProjects = [],
  depotLocations = [],
  currentRole = 'DEPOT_MANAGER',
  lang,
  remoteBridge = null,
  onQuickAction,
  onViewExistingItem,
  onItemRegistered,
  onCatalogRefresh,
  onShowToast,
}: MobileBarcodeScannerModalProps) {
  const d = DICTIONARY[lang].scanner;
  const common = DICTIONARY[lang].common;
  const tm = DICTIONARY[lang].media;
  const tc = DICTIONARY[lang].camera;
  const { rates, fxSource } = useCurrency();
  const isRemoteCompanionMode = Boolean(remoteBridge?.channelId);

  // Dual-Mode Switcher: 'SCAN_LOOKUP' vs 'MANUAL_ADD'
  const [activeMode, setActiveMode] = useState<'SCAN_LOOKUP' | 'MANUAL_ADD'>(
    'SCAN_LOOKUP'
  );

  // Camera & Multi-Device Enumerator State
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraPaused, setCameraPaused] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem(PREFERRED_CAMERA_STORAGE_KEY) || '';
      } catch {
        return '';
      }
    }
    return '';
  });
  const [engineStatus, setEngineStatus] = useState<
    'INITIALIZING' | 'READY' | 'ERROR'
  >('INITIALIZING');
  const [showDesktopHint, setShowDesktopHint] = useState<boolean>(false);
  const [stillPhotoBusy, setStillPhotoBusy] = useState<boolean>(false);
  const [stillPhotoFeedback, setStillPhotoFeedback] = useState<string | null>(
    null
  );

  // Desktop "Use Phone Camera" Bridge State
  const [phoneBridgeActive, setPhoneBridgeActive] = useState<boolean>(false);
  const [bridgeLoading, setBridgeLoading] = useState<boolean>(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [bridgeSession, setBridgeSession] =
    useState<DesktopBridgeSessionState | null>(null);
  const [phoneConnected, setPhoneConnected] = useState<boolean>(false);
  const [bridgeCopied, setBridgeCopied] = useState<boolean>(false);

  // Mobile Companion Remote-Scanner Feedback State
  const [remoteConnected, setRemoteConnected] = useState<boolean>(false);
  const [remoteSentCount, setRemoteSentCount] = useState<number>(0);
  const [remoteLastSent, setRemoteLastSent] = useState<{
    code: string;
    format: string;
  } | null>(null);

  // Milestone v2.9.1 / v3.2.4: Multi-Barcode Session Staging Tray, Single-Barcode Guardrail & Inline Link-to-Item
  const [manualInput, setManualInput] = useState<string>('');
  const [scanFlash, setScanFlash] = useState<boolean>(false);
  const [detectedBarcodes, setDetectedBarcodes] = useState<
    StagedBarcodeEntry[]
  >([]);
  const [selectedNewBarcode, setSelectedNewBarcode] = useState<string | null>(
    null
  );
  const [linkPickerOpen, setLinkPickerOpen] = useState<boolean>(false);
  const [linkSearchQuery, setLinkSearchQuery] = useState<string>('');
  const [linkingBarcode, setLinkingBarcode] = useState<boolean>(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  // External Lookup Badge in Manual Add form
  const [externalLookingUp, setExternalLookingUp] = useState<boolean>(false);
  const [externalSuggestionSource, setExternalSuggestionSource] = useState<
    string | null
  >(null);
  const [externalLookupMissed, setExternalLookupMissed] =
    useState<boolean>(false);

  // Registration Form State
  const [isRegistering, setIsRegistering] = useState<boolean>(false);
  const [regProjectId, setRegProjectId] = useState<string>('PRJ-02');
  const [regProductDomain, setRegProductDomain] = useState<string>(
    'CONSTRUCTION_MATERIALS'
  );
  const [regCategory, setRegCategory] = useState<string>(
    d.categories[0] || 'Mekanik & İklimlendirme'
  );
  const [regSubcategory, setRegSubcategory] = useState<string>('');
  const [regNameTr, setRegNameTr] = useState<string>('');
  const [regNameEn, setRegNameEn] = useState<string>('');
  const [regUnit, setRegUnit] = useState<string>(d.units[0] || 'adet');
  const [regBarcode, setRegBarcode] = useState<string>('');
  const [regLegacyCode, setRegLegacyCode] = useState<string>('');
  const [regBrandModel, setRegBrandModel] = useState<string>('');
  const [regIsIkea, setRegIsIkea] = useState<boolean>(false);
  const [autoGeneratedIkeaSku, setAutoGeneratedIkeaSku] = useState<
    string | null
  >(null);
  const [regSupplier, setRegSupplier] = useState<string>('');
  const [regBaseCostEur, setRegBaseCostEur] = useState<number>(0);
  const [regSourceCurrency, setRegSourceCurrency] = useState<string>('GBP');
  const [regMarkupPct, setRegMarkupPct] = useState<number>(15);
  const [regPackagingType, setRegPackagingType] =
    useState<PackagingUnitType>('SINGLE_ITEM');
  const [regPieceCount, setRegPieceCount] = useState<number>(1);
  const [regIsTrackable, setRegIsTrackable] = useState<boolean>(false);
  const [regSerialNo, setRegSerialNo] = useState<string>('');
  const [regWarrantyDate, setRegWarrantyDate] = useState<string>('');
  const [regProductUrl, setRegProductUrl] = useState<string>('');
  const [regSpec, setRegSpec] = useState<string>('');
  const [regAttributes, setRegAttributes] = useState<Record<string, unknown>>(
    {}
  );
  const [regFormKey, setRegFormKey] = useState<number>(0);
  const [regInitialQty, setRegInitialQty] = useState<number>(1);
  const [regIrsaliye, setRegIrsaliye] = useState<string>('');
  const [regReceiptFile, setRegReceiptFile] = useState<File | null>(null);
  const [regSubmitting, setRegSubmitting] = useState<boolean>(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [regSuccessMessage, setRegSuccessMessage] = useState<string | null>(
    null
  );

  // Milestone v2.9.0 / v2.9.3: Top-Mounted Reference Photo Hero + Cross-Device Live Camera
  const [regRefPhoto, setRegRefPhoto] = useState<CompressedImageResult | null>(
    null
  );
  const [regPhotoSource, setRegPhotoSource] =
    useState<MediaSourceType>('CAMERA');
  const [regPhotoCompressing, setRegPhotoCompressing] =
    useState<boolean>(false);
  const [isRefWebcamOpen, setIsRefWebcamOpen] = useState<boolean>(false);

  // Refs for camera, Web Worker decoder, Realtime bridge, and synchronous deduplication
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanLoopRef = useRef<number | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerBusyRef = useRef<boolean>(false);
  const workerReqIdRef = useRef<number>(0);
  const minLiveRequestIdRef = useRef<number>(0);
  const scanLoopActiveRef = useRef<boolean>(false);
  const emptyFrameCountRef = useRef<number>(0);
  const stillPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const stillPhotoResolversRef = useRef<
    Map<number, (symbols: DecodedBarcodeSymbol[]) => void>
  >(new Map());
  const seenCodesRef = useRef<Set<string>>(new Set());
  const regDevicePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const regReceiptInputRef = useRef<HTMLInputElement | null>(null);
  const desktopBridgeChannelRef = useRef<ReturnType<
    typeof supabase.channel
  > | null>(null);
  const remoteBridgeChannelRef = useRef<ReturnType<
    typeof supabase.channel
  > | null>(null);
  const remoteLastSentMapRef = useRef<Map<string, number>>(new Map());

  // Cleanup Reference Photo object URL
  useEffect(() => {
    return () => {
      if (regRefPhoto?.previewUrl) {
        URL.revokeObjectURL(regRefPhoto.previewUrl);
      }
    };
  }, [regRefPhoto]);

  // Web Audio Synth Beep
  const playBeep = useCallback(() => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const audioCtx = new AudioCtx();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(940, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.09, audioCtx.currentTime);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.12);
    } catch {
      // Audio autoplay policy fallback
    }
  }, []);

  // Direct external lookup button inside Manual Add form
  const triggerManualExternalLookup = useCallback(async (code: string) => {
    if (!isEligibleForExternalLookup(code)) return;
    setExternalLookingUp(true);
    setExternalSuggestionSource(null);
    setExternalLookupMissed(false);
    try {
      const res = await fetch(
        `/api/depot/barcode-lookup?code=${encodeURIComponent(code)}`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          found?: boolean;
          name?: string;
          brand?: string;
          specification?: string;
          source?: string;
          publicMatch?: {
            found?: boolean;
            source?: string;
            title?: string;
            brand?: string;
            specification?: string;
            categoryHint?: string;
          };
        };
        const pm = data.publicMatch;
        const isHit = Boolean(pm?.found || data.found);
        const resolvedTitle = pm?.title || data.name;
        const resolvedBrand = pm?.brand || data.brand;
        const resolvedSpec =
          pm?.specification || data.specification || pm?.categoryHint;
        const resolvedSource = pm?.source || data.source || 'Public Directory';

        if (isHit) {
          if (resolvedTitle) {
            setRegNameTr(resolvedTitle);
            setRegNameEn(resolvedTitle);
          }
          if (resolvedBrand) {
            setRegBrandModel(resolvedBrand);
          }
          if (resolvedSpec) {
            setRegSpec(resolvedSpec);
          }
          setExternalSuggestionSource(resolvedSource);
        } else {
          setExternalLookupMissed(true);
        }
      }
    } catch {
      // Ignore timeout or miss gracefully
    } finally {
      setExternalLookingUp(false);
    }
  }, []);

  /**
   * Hardened Two-Tier Resolution Pipeline (NEVER auto-redirects to Manual Add):
   * Priority 1 — Existing Supabase Inventory (always wins, NEVER calls external API).
   * Priority 2 — Smart Public Directory Lookup (skipped immediately for URLs / non-GTINs).
   */
  const stageAndResolveBarcode = useCallback(
    async (rawCode: string, format: string) => {
      const clean = rawCode.trim();
      if (!clean) return;

      const dedupeKey = clean.toLowerCase();
      if (seenCodesRef.current.has(dedupeKey)) {
        return;
      }
      if (seenCodesRef.current.size >= MAX_STAGED_BARCODES) {
        return;
      }

      seenCodesRef.current.add(dedupeKey);
      playBeep();
      setScanFlash(true);
      setTimeout(() => setScanFlash(false), 220);

      const normalizedScanned = normalizeBarcode(clean);
      const unwrappedScanned = normalizedScanned
        ? unwrapGtin14ToEan13(normalizedScanned)
        : null;
      const parsedIkea = parseIkeaBarcode(clean);
      const initialClassification = classifyBarcodeCode(clean, format);
      const initialGs1 = resolveGs1TurkeyPrefix(unwrappedScanned || clean);

      const initialEntry: StagedBarcodeEntry = {
        code: clean,
        format: format || 'MANUAL',
        status: 'CHECKING',
        classification: initialClassification,
        gs1CountryCode: initialGs1.gs1CountryCode,
        isTurkishGs1: initialGs1.isTurkishGs1,
        detectedAt: Date.now(),
      };

      setDetectedBarcodes((prev) => {
        if (
          prev.length >= MAX_STAGED_BARCODES ||
          prev.some((e) => e.code.toLowerCase() === dedupeKey)
        ) {
          return prev;
        }
        return [...prev, initialEntry];
      });

      const updateEntry = (patch: Partial<StagedBarcodeEntry>) => {
        setDetectedBarcodes((prev) =>
          prev.map((entry) =>
            entry.code.toLowerCase() === dedupeKey
              ? { ...entry, ...patch }
              : entry
          )
        );
      };

      const candidateKeys = new Set<string>([dedupeKey]);
      if (normalizedScanned) candidateKeys.add(normalizedScanned.toLowerCase());
      if (unwrappedScanned) candidateKeys.add(unwrappedScanned.toLowerCase());
      if (parsedIkea?.isIkea) {
        candidateKeys.add(parsedIkea.articleRaw.toLowerCase());
        candidateKeys.add(parsedIkea.articleFormatted.toLowerCase());
      }

      // =========================================================
      // PRIORITY 1: EXISTING SUPABASE INVENTORY (ALWAYS WINS)
      // =========================================================
      let foundAsset = assetRegister.find(
        (a) =>
          candidateKeys.has(a.serial_number.toLowerCase()) ||
          candidateKeys.has(a.asset_tag.toLowerCase()) ||
          Boolean(
            a.barcode_ean && candidateKeys.has(a.barcode_ean.toLowerCase())
          )
      );

      let foundCatalog = catalogItems.find((c) => {
        if (c.barcode_ean && candidateKeys.has(c.barcode_ean.toLowerCase())) {
          return true;
        }
        if (c.legacy_code && candidateKeys.has(c.legacy_code.toLowerCase())) {
          return true;
        }
        if (
          c.manufacturer_article &&
          candidateKeys.has(c.manufacturer_article.toLowerCase())
        ) {
          return true;
        }
        if (c.item_id === clean) return true;
        const rawAlternates = c.attributes?.alternate_barcodes;
        if (Array.isArray(rawAlternates)) {
          return rawAlternates.some((alt) =>
            candidateKeys.has(String(alt || '').trim().toLowerCase())
          );
        }
        return false;
      });

      // Query live Supabase tables if not in local cache
      if (!foundCatalog && !foundAsset) {
        try {
          const isPostgrestOrSafe = /^[A-Za-z0-9._-]+$/.test(clean);

          if (isPostgrestOrSafe) {
            const { data: dbCatalog } = await supabase
              .from('inventory_catalog')
              .select('*')
              .or(
                `barcode_ean.eq.${clean},legacy_code.ilike.${clean},manufacturer_article.ilike.${clean}`
              )
              .limit(1)
              .maybeSingle();

            if (dbCatalog) {
              foundCatalog = dbCatalog as InventoryCatalogItem;
            } else {
              const { data: dbAsset } = await supabase
                .from('asset_register')
                .select('*, catalog_item:inventory_catalog(*)')
                .or(
                  `serial_number.ilike.${clean},asset_tag.ilike.${clean},barcode_ean.eq.${clean}`
                )
                .limit(1)
                .maybeSingle();

              if (dbAsset) {
                foundAsset = dbAsset as AssetRegisterItem;
                if (dbAsset.catalog_item) {
                  foundCatalog = dbAsset.catalog_item as InventoryCatalogItem;
                }
              }
            }
          } else {
            const { data: dbCatalog } = await supabase
              .from('inventory_catalog')
              .select('*')
              .eq('barcode_ean', clean)
              .limit(1)
              .maybeSingle();

            if (dbCatalog) {
              foundCatalog = dbCatalog as InventoryCatalogItem;
            }
          }
        } catch {
          // Continue cleanly if live query fails
        }
      }

      if (foundAsset && !foundCatalog) {
        foundCatalog = catalogItems.find(
          (c) => c.item_id === foundAsset?.catalog_item_id
        );
      }

      if (foundCatalog) {
        updateEntry({
          status: 'INVENTORY_MATCH',
          inventoryItem: foundCatalog,
          inventoryAsset: foundAsset || undefined,
        });
        return;
      }

      // =========================================================
      // PRIORITY 2: SMART PUBLIC DIRECTORY LOOKUP (NEW CODES ONLY)
      // =========================================================
      if (!isEligibleForExternalLookup(clean)) {
        updateEntry({
          status: 'UNLISTED',
          skippedExternalReason: 'URL_OR_NON_GTIN',
        });
        return;
      }

      try {
        const res = await fetch(
          `/api/depot/barcode-lookup?code=${encodeURIComponent(clean)}&format=${encodeURIComponent(format || 'MANUAL')}`
        );
        if (res.ok) {
          const data = (await res.json()) as {
            foundInCatalog?: boolean;
            catalogItem?: InventoryCatalogItem | null;
            found?: boolean;
            classification?: BarcodeClassification;
            name?: string;
            brand?: string;
            specification?: string;
            source?: string;
            suggestedDomain?:
              | 'CONSTRUCTION_MATERIALS'
              | 'FURNISHING_AND_EQUIPMENT';
            suggestedCategory?: string | null;
            ikeaMetadata?: IkeaPreviewMetadata | null;
            gs1CountryCode?: string | null;
            isTurkishGs1?: boolean;
            skippedReason?: 'URL_OR_NON_GTIN';
            publicMatch?: {
              found?: boolean;
              source?: string;
              classification?: BarcodeClassification;
              title?: string;
              brand?: string;
              categoryHint?: string;
              suggestedDomain?:
                | 'CONSTRUCTION_MATERIALS'
                | 'FURNISHING_AND_EQUIPMENT';
              specification?: string;
              imageUrl?: string;
              gs1CountryCode?: string | null;
              isTurkishGs1?: boolean;
              ikeaMetadata?: IkeaPreviewMetadata | null;
            };
          };

          const resolvedClassification =
            data.publicMatch?.classification ||
            data.classification ||
            initialClassification;
          const resolvedIkeaMeta =
            data.publicMatch?.ikeaMetadata ?? data.ikeaMetadata ?? null;

          if (data.foundInCatalog && data.catalogItem) {
            updateEntry({
              status: 'INVENTORY_MATCH',
              classification: 'INVENTORY_MATCH',
              inventoryItem: data.catalogItem,
              ikeaMetadata: resolvedIkeaMeta,
              gs1CountryCode: data.gs1CountryCode ?? null,
              isTurkishGs1: Boolean(data.isTurkishGs1),
            });
            return;
          }

          const pm = data.publicMatch;
          const isPublicHit = Boolean(pm?.found || data.found);
          const resolvedGs1Country =
            pm?.gs1CountryCode ?? data.gs1CountryCode ?? null;
          const resolvedTurkishGs1 = Boolean(
            pm?.isTurkishGs1 || data.isTurkishGs1 || isTurkishGs1Barcode(clean)
          );

          if (isPublicHit) {
            updateEntry({
              status: 'PUBLIC_MATCH',
              classification: resolvedClassification,
              gs1CountryCode: resolvedGs1Country,
              isTurkishGs1: resolvedTurkishGs1,
              ikeaMetadata: resolvedIkeaMeta,
              suggestedDomain:
                pm?.suggestedDomain || data.suggestedDomain || undefined,
              publicSuggestion: {
                name: pm?.title || data.name,
                brand: pm?.brand || data.brand,
                specification:
                  pm?.specification || data.specification || pm?.categoryHint,
                source: pm?.source || data.source || 'Public Directory',
                categoryHint:
                  pm?.categoryHint || data.suggestedCategory || undefined,
                imageUrl: pm?.imageUrl || resolvedIkeaMeta?.imageUrl,
              },
            });
            return;
          }

          updateEntry({
            status: 'UNLISTED',
            classification: resolvedClassification,
            gs1CountryCode: resolvedGs1Country,
            isTurkishGs1: resolvedTurkishGs1,
            ikeaMetadata: resolvedIkeaMeta,
            skippedExternalReason: data.skippedReason,
          });
          return;
        }
      } catch {
        // Network error falls through gracefully to UNLISTED
      }

      updateEntry({
        status: 'UNLISTED',
        isTurkishGs1: isTurkishGs1Barcode(clean),
      });
    },
    [assetRegister, catalogItems, playBeep]
  );

  // Broadcast decoded barcode to paired desktop in Remote Phone Camera Mode
  const broadcastRemoteBarcode = useCallback(
    (rawCode: string, format: string) => {
      const clean = rawCode.trim();
      if (!clean || !remoteBridgeChannelRef.current) return;

      const key = clean.toLowerCase();
      const now = Date.now();
      const lastSent = remoteLastSentMapRef.current.get(key) || 0;
      if (now - lastSent < REMOTE_SCAN_COOLDOWN_MS) {
        return;
      }
      remoteLastSentMapRef.current.set(key, now);

      playBeep();
      setScanFlash(true);
      setTimeout(() => setScanFlash(false), 220);

      void remoteBridgeChannelRef.current.send({
        type: 'broadcast',
        event: 'barcode_scanned',
        payload: {
          code: clean,
          format: format || 'BARCODE',
          scannedAt: new Date().toISOString(),
        },
      });

      setRemoteSentCount((prev) => prev + 1);
      setRemoteLastSent({ code: clean, format: format || 'BARCODE' });
    },
    [playBeep]
  );

  // Enumerate Cameras & Sync Active Sensor ID
  const refreshCameras = useCallback(async (activeTrackDeviceId?: string) => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((dev) => dev.kind === 'videoinput');
      setVideoDevices(videoInputs);

      if (activeTrackDeviceId) {
        setSelectedDeviceId(activeTrackDeviceId);
      } else if (videoInputs.length > 0) {
        setSelectedDeviceId((prev) => {
          if (prev && videoInputs.some((dItem) => dItem.deviceId === prev)) {
            return prev;
          }
          return videoInputs[0].deviceId;
        });
      }
    } catch {
      // Ignore enumeration failure
    }
  }, []);

  // Stop Camera Stream (always stops all MediaStreamTracks cleanly)
  const stopCamera = useCallback(() => {
    if (scanLoopRef.current) {
      cancelAnimationFrame(scanLoopRef.current);
      scanLoopRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  // Start Camera Stream with Safe Track Handoff & Stale-Device Fallback
  const startCamera = useCallback(
    async (requestedDeviceId?: string) => {
      setCameraError(null);
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error(d.cameraUnavailable);
        }

        // Always stop all prior tracks before requesting a new sensor
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = null;
        }

        const attemptOpen = async (deviceId?: string) => {
          const constraints: MediaStreamConstraints = {
            video: deviceId
              ? {
                  deviceId: { exact: deviceId },
                  width: { ideal: 1280 },
                  height: { ideal: 720 },
                }
              : {
                  facingMode: { ideal: 'environment' },
                  width: { ideal: 1280 },
                  height: { ideal: 720 },
                },
            audio: false,
          };
          return navigator.mediaDevices.getUserMedia(constraints);
        };

        let stream: MediaStream;
        try {
          stream = await attemptOpen(requestedDeviceId);
        } catch (firstErr) {
          // If saved deviceId was unplugged/unavailable, fall back cleanly to default camera
          if (requestedDeviceId) {
            try {
              localStorage.removeItem(PREFERRED_CAMERA_STORAGE_KEY);
            } catch {
              // ignore storage error
            }
            stream = await attemptOpen(undefined);
          } else {
            throw firstErr;
          }
        }

        streamRef.current = stream;

        // Optional continuous autofocus hint for webcams that support it; gracefully ignored on fixed-focus webcams
        const activeVideoTrack = stream.getVideoTracks()[0];
        if (activeVideoTrack?.applyConstraints) {
          try {
            await activeVideoTrack.applyConstraints({
              advanced: [
                {
                  focusMode: 'continuous',
                } as unknown as MediaTrackConstraintSet,
              ],
            });
          } catch {
            // Fixed-focus laptop webcams ignore unsupported focusMode cleanly
          }
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setCameraActive(true);
        }

        const activeTrackDeviceId = activeVideoTrack?.getSettings().deviceId;
        await refreshCameras(activeTrackDeviceId);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setCameraError(msg || d.cameraUnavailable);
        setCameraActive(false);
      }
    },
    [d.cameraUnavailable, refreshCameras]
  );

  // Explicit Camera Switcher + LocalStorage Persistence
  const handleCameraChange = (newDeviceId: string) => {
    try {
      if (newDeviceId) {
        localStorage.setItem(PREFERRED_CAMERA_STORAGE_KEY, newDeviceId);
      }
    } catch {
      // ignore storage error
    }
    setCameraPaused(false);
    setSelectedDeviceId(newDeviceId);
  };

  const handleFlipCamera = () => {
    if (videoDevices.length < 2) return;
    const currentIdx = videoDevices.findIndex(
      (dev) => dev.deviceId === selectedDeviceId
    );
    const nextIdx = (currentIdx + 1) % videoDevices.length;
    const nextDevice = videoDevices[nextIdx];
    if (nextDevice?.deviceId) {
      handleCameraChange(nextDevice.deviceId);
    }
  };

  // Clear Session Staging Tray
  const handleClearTray = useCallback(() => {
    seenCodesRef.current.clear();
    setDetectedBarcodes([]);
    setSelectedNewBarcode(null);
    setManualInput('');
    setRegSuccessMessage(null);
  }, []);

  // Desktop: Request Signed Pairing Token & Subscribe to Supabase Realtime Bridge
  const startDesktopPhoneBridge = useCallback(async () => {
    stopCamera();
    setPhoneBridgeActive(true);
    setBridgeLoading(true);
    setBridgeError(null);
    setPhoneConnected(false);
    setBridgeCopied(false);

    if (desktopBridgeChannelRef.current) {
      void supabase.removeChannel(desktopBridgeChannelRef.current);
      desktopBridgeChannelRef.current = null;
    }

    try {
      const res = await fetch('/api/depot/scan-bridge', {
        method: 'POST',
        credentials: 'include',
      });
      const data = (await res.json()) as {
        token?: string;
        channelId?: string;
        pairingCode?: string;
        pairUrl?: string;
        expiresAt?: string;
        error?: string;
      };

      if (!res.ok || !data.channelId || !data.pairUrl || !data.token) {
        setBridgeError(data.error || d.bridgeError);
        setBridgeLoading(false);
        return;
      }

      setBridgeSession({
        token: data.token,
        channelId: data.channelId,
        pairingCode: data.pairingCode || '',
        pairUrl: data.pairUrl,
        expiresAt: data.expiresAt || '',
      });

      const channel = supabase
        .channel(`scan-bridge:${data.channelId}`, {
          config: { broadcast: { self: false } },
        })
        .on('broadcast', { event: 'phone_ready' }, () => {
          setPhoneConnected(true);
          playBeep();
        })
        .on('broadcast', { event: 'barcode_scanned' }, (msg) => {
          const payload = msg.payload as {
            code?: string;
            format?: string;
          } | null;
          const scannedCode = payload?.code?.trim();
          if (scannedCode) {
            setPhoneConnected(true);
            void stageAndResolveBarcode(
              scannedCode,
              payload?.format || 'PHONE_CAMERA'
            );
          }
        })
        .subscribe();

      desktopBridgeChannelRef.current = channel;
    } catch (err: unknown) {
      setBridgeError(
        err instanceof Error ? err.message : d.bridgeError
      );
    } finally {
      setBridgeLoading(false);
    }
  }, [d.bridgeError, playBeep, stageAndResolveBarcode, stopCamera]);

  const stopDesktopPhoneBridge = useCallback(() => {
    if (desktopBridgeChannelRef.current) {
      void supabase.removeChannel(desktopBridgeChannelRef.current);
      desktopBridgeChannelRef.current = null;
    }
    setPhoneBridgeActive(false);
    setBridgeLoading(false);
    setBridgeError(null);
    setBridgeSession(null);
    setPhoneConnected(false);
    setBridgeCopied(false);
  }, []);

  const handleCopyBridgeUrl = async () => {
    if (!bridgeSession?.pairUrl) return;
    try {
      await navigator.clipboard.writeText(bridgeSession.pairUrl);
      setBridgeCopied(true);
      setTimeout(() => setBridgeCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  // Manage Mobile Companion Realtime Channel when remoteBridge is active
  useEffect(() => {
    if (!isOpen || !remoteBridge?.channelId) {
      if (remoteBridgeChannelRef.current) {
        void supabase.removeChannel(remoteBridgeChannelRef.current);
        remoteBridgeChannelRef.current = null;
      }
      return;
    }

    const channel = supabase
      .channel(`scan-bridge:${remoteBridge.channelId}`, {
        config: { broadcast: { self: false } },
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRemoteConnected(true);
          void channel.send({
            type: 'broadcast',
            event: 'phone_ready',
            payload: { connectedAt: new Date().toISOString() },
          });
        }
      });

    remoteBridgeChannelRef.current = channel;
    const remoteLastSentMap = remoteLastSentMapRef.current;

    return () => {
      setRemoteConnected(false);
      remoteLastSentMap.clear();
      if (remoteBridgeChannelRef.current) {
        void supabase.removeChannel(remoteBridgeChannelRef.current);
        remoteBridgeChannelRef.current = null;
      }
    };
  }, [isOpen, remoteBridge?.channelId]);

  // Manage Camera on Modal Open/Close, Pause/Resume, Phone Bridge & Mode Switch
  useEffect(() => {
    const shouldRunLocalCamera =
      isOpen &&
      activeMode === 'SCAN_LOOKUP' &&
      !isRegistering &&
      !cameraPaused &&
      !phoneBridgeActive;

    let cancelled = false;
    if (shouldRunLocalCamera) {
      const bootTimer = setTimeout(() => {
        if (!cancelled) {
          void startCamera(selectedDeviceId || undefined);
        }
      }, 0);
      return () => {
        cancelled = true;
        clearTimeout(bootTimer);
        stopCamera();
      };
    }

    const stopTimer = setTimeout(() => {
      stopCamera();
      if (!isOpen) {
        seenCodesRef.current.clear();
        remoteLastSentMapRef.current.clear();
        setDetectedBarcodes([]);
        setSelectedNewBarcode(null);
        setLinkPickerOpen(false);
        setLinkSearchQuery('');
        setLinkError(null);
        setCameraPaused(false);
        setIsRegistering(false);
        setIsRefWebcamOpen(false);
        setActiveMode('SCAN_LOOKUP');
        setRegSuccessMessage(null);
        setRegError(null);
        setExternalSuggestionSource(null);
        setRegAttributes({});
        setRegRefPhoto(null);
        setManualInput('');
        setRemoteSentCount(0);
        setRemoteLastSent(null);
        stopDesktopPhoneBridge();
      }
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(stopTimer);
      stopCamera();
    };
  }, [
    isOpen,
    activeMode,
    isRegistering,
    cameraPaused,
    phoneBridgeActive,
    selectedDeviceId,
    startCamera,
    stopCamera,
    stopDesktopPhoneBridge,
  ]);

  // Keep latest decode callbacks synchronized for the Web Worker handler
  const decodeHandlersRef = useRef({
    isRemoteCompanionMode,
    broadcastRemoteBarcode,
    stageAndResolveBarcode,
  });
  useEffect(() => {
    decodeHandlersRef.current = {
      isRemoteCompanionMode,
      broadcastRemoteBarcode,
      stageAndResolveBarcode,
    };
  }, [isRemoteCompanionMode, broadcastRemoteBarcode, stageAndResolveBarcode]);

  // Draw decoded bounding polygon & symbology badge onto overlay canvas
  const drawOverlaySymbols = useCallback(
    (symbols: DecodedBarcodeSymbol[], frameW: number, frameH: number) => {
      const overlayCanvas = canvasOverlayRef.current;
      const overlayCtx = overlayCanvas?.getContext('2d');
      if (!overlayCanvas || !overlayCtx) return;

      overlayCanvas.width = frameW;
      overlayCanvas.height = frameH;
      overlayCtx.clearRect(0, 0, frameW, frameH);

      for (const sym of symbols) {
        const pts = sym.cornerPoints;
        if (!pts || pts.length < 4) continue;

        overlayCtx.beginPath();
        overlayCtx.moveTo(pts[0].x, pts[0].y);
        overlayCtx.lineTo(pts[1].x, pts[1].y);
        overlayCtx.lineTo(pts[2].x, pts[2].y);
        overlayCtx.lineTo(pts[3].x, pts[3].y);
        overlayCtx.closePath();
        overlayCtx.lineWidth = 4;
        overlayCtx.strokeStyle = sym.isMirroredMatch
          ? '#06b6d4'
          : sym.passUsed === 'BOOST'
            ? '#f59e0b'
            : '#10b981';
        overlayCtx.stroke();

        const labelX = Math.min(pts[0].x, pts[1].x, pts[2].x, pts[3].x);
        const labelY = Math.min(pts[0].y, pts[1].y, pts[2].y, pts[3].y);
        const tagText = `${formatBarcodeTypeLabel(sym.format)}${
          sym.isMirroredMatch
            ? ' (MIRRORED)'
            : sym.passUsed === 'BOOST'
              ? ' (BOOST)'
              : ''
        }`;

        overlayCtx.fillStyle = sym.isMirroredMatch
          ? '#0891b2'
          : sym.passUsed === 'BOOST'
            ? '#d97706'
            : '#059669';
        overlayCtx.fillRect(
          labelX,
          Math.max(0, labelY - 24),
          tagText.length * 8 + 12,
          22
        );
        overlayCtx.fillStyle = '#ffffff';
        overlayCtx.font = 'bold 11px Oswald, sans-serif';
        overlayCtx.fillText(tagText, labelX + 6, Math.max(14, labelY - 8));
      }
    },
    []
  );

  // Dedicated Self-Hosted ZXing-WASM Web Worker Lifecycle (Clean Termination on Close/Unmount)
  useEffect(() => {
    if (!isOpen) {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      workerBusyRef.current = false;
      stillPhotoResolversRef.current.clear();
      return;
    }

    let isMounted = true;
    const initTimer = setTimeout(() => {
      if (isMounted) {
        setEngineStatus('INITIALIZING');
      }
    }, 0);

    try {
      const worker = new Worker(
        new URL('../workers/barcodeDecoder.worker.ts', import.meta.url),
        { type: 'module' }
      );
      workerRef.current = worker;

      worker.onmessage = (event: MessageEvent<BarcodeWorkerDecodeResponse>) => {
        if (!isMounted) return;
        const msg = event.data;
        if (!msg) return;

        if (msg.type === 'READY') {
          setEngineStatus('READY');
          return;
        }

        const reqId = msg.requestId;
        if (
          typeof reqId === 'number' &&
          stillPhotoResolversRef.current.has(reqId)
        ) {
          const resolveFn = stillPhotoResolversRef.current.get(reqId);
          stillPhotoResolversRef.current.delete(reqId);
          resolveFn?.(msg.symbols || []);
          return;
        }

        workerBusyRef.current = false;

        if (msg.type === 'ERROR') {
          if (reqId === undefined) {
            setEngineStatus('ERROR');
          }
          return;
        }

        if (msg.type !== 'DECODE_RESULT') return;

        // Discard stale responses arriving after pause, close, or mode switch
        if (
          !scanLoopActiveRef.current ||
          (typeof reqId === 'number' && reqId < minLiveRequestIdRef.current)
        ) {
          return;
        }

        const symbols = msg.symbols || [];
        const video = videoRef.current;
        if (video && video.videoWidth > 0 && video.videoHeight > 0) {
          drawOverlaySymbols(symbols, video.videoWidth, video.videoHeight);
        }

        if (symbols.length > 0) {
          emptyFrameCountRef.current = 0;
          const handlers = decodeHandlersRef.current;
          for (const sym of symbols) {
            if (handlers.isRemoteCompanionMode) {
              handlers.broadcastRemoteBarcode(sym.text, sym.format);
            } else {
              void handlers.stageAndResolveBarcode(sym.text, sym.format);
            }
          }
        } else {
          emptyFrameCountRef.current += 1;
        }
      };

      worker.onerror = () => {
        if (isMounted) {
          workerBusyRef.current = false;
          setEngineStatus('ERROR');
        }
      };
    } catch (err) {
      console.error('Failed to spawn ZXing Web Worker:', err);
      setTimeout(() => {
        if (isMounted) setEngineStatus('ERROR');
      }, 0);
    }

    const resolversMap = stillPhotoResolversRef.current;
    return () => {
      isMounted = false;
      clearTimeout(initTimer);
      scanLoopActiveRef.current = false;
      workerBusyRef.current = false;
      resolversMap.clear();
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
    };
  }, [isOpen, drawOverlaySymbols]);

  // Desktop-only positioning hint after ~3.5 seconds without a barcode match
  useEffect(() => {
    const activeForHint =
      isOpen &&
      activeMode === 'SCAN_LOOKUP' &&
      !isRegistering &&
      !cameraPaused &&
      !phoneBridgeActive &&
      cameraActive &&
      detectedBarcodes.length === 0;

    if (!activeForHint) {
      const clearTimer = setTimeout(() => setShowDesktopHint(false), 0);
      return () => clearTimeout(clearTimer);
    }

    const timer = setTimeout(() => {
      setShowDesktopHint(true);
    }, 3500);

    return () => clearTimeout(timer);
  }, [
    isOpen,
    activeMode,
    isRegistering,
    cameraPaused,
    phoneBridgeActive,
    cameraActive,
    detectedBarcodes.length,
  ]);

  // Center-ROI Frame Dispatch Loop -> Web Worker (Zero-Copy ArrayBuffer Transfer)
  useEffect(() => {
    if (
      !isOpen ||
      activeMode !== 'SCAN_LOOKUP' ||
      isRegistering ||
      cameraPaused ||
      phoneBridgeActive ||
      !cameraActive ||
      !videoRef.current
    ) {
      scanLoopActiveRef.current = false;
      workerBusyRef.current = false;
      minLiveRequestIdRef.current = workerReqIdRef.current + 1;
      return;
    }

    scanLoopActiveRef.current = true;
    emptyFrameCountRef.current = 0;
    let lastDispatchedLiveReqId = 0;
    const offscreenCanvas = document.createElement('canvas');
    const offscreenCtx = offscreenCanvas.getContext('2d', {
      willReadFrequently: true,
    });

    const checkFrame = () => {
      if (
        !scanLoopActiveRef.current ||
        !videoRef.current ||
        videoRef.current.readyState < 2
      ) {
        if (scanLoopActiveRef.current) {
          scanLoopRef.current = requestAnimationFrame(checkFrame);
        }
        return;
      }

      const video = videoRef.current;
      const worker = workerRef.current;

      if (
        worker &&
        offscreenCtx &&
        !workerBusyRef.current &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        try {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          const roi = computeCenterRoi(vw, vh, 0.8, 0.6);

          if (
            offscreenCanvas.width !== roi.width ||
            offscreenCanvas.height !== roi.height
          ) {
            offscreenCanvas.width = roi.width;
            offscreenCanvas.height = roi.height;
          }

          // Crop to centered viewfinder ROI before extracting ImageData
          offscreenCtx.drawImage(
            video,
            roi.x,
            roi.y,
            roi.width,
            roi.height,
            0,
            0,
            roi.width,
            roi.height
          );
          const imgData = offscreenCtx.getImageData(
            0,
            0,
            roi.width,
            roi.height
          );

          // Auto-escalate to Pass 2 (BOOST) after 2 consecutive empty FAST frames
          const passMode: WorkerPassMode =
            emptyFrameCountRef.current >= 2 &&
            emptyFrameCountRef.current % 3 === 2
              ? 'BOOST'
              : 'FAST';

          const reqId = ++workerReqIdRef.current;
          lastDispatchedLiveReqId = reqId;
          workerBusyRef.current = true;

          const reqPayload: BarcodeWorkerDecodeRequest = {
            type: 'DECODE',
            requestId: reqId,
            buffer: imgData.data.buffer,
            width: roi.width,
            height: roi.height,
            roiOffsetX: roi.x,
            roiOffsetY: roi.y,
            passMode,
            allowMirrorFallback: true,
          };

          worker.postMessage(reqPayload, [imgData.data.buffer]);
        } catch {
          workerBusyRef.current = false;
        }
      }

      if (scanLoopActiveRef.current) {
        scanLoopRef.current = requestAnimationFrame(checkFrame);
      }
    };

    scanLoopRef.current = requestAnimationFrame(checkFrame);

    return () => {
      scanLoopActiveRef.current = false;
      workerBusyRef.current = false;
      if (lastDispatchedLiveReqId > 0) {
        minLiveRequestIdRef.current = Math.max(
          minLiveRequestIdRef.current,
          lastDispatchedLiveReqId + 1
        );
      }
      if (scanLoopRef.current) {
        cancelAnimationFrame(scanLoopRef.current);
        scanLoopRef.current = null;
      }
    };
  }, [
    isOpen,
    activeMode,
    isRegistering,
    cameraPaused,
    phoneBridgeActive,
    cameraActive,
  ]);

  // Ephemeral Zero-Storage Photo Decode:
  // Draws selected image strictly in browser memory -> Worker Pass 2 (BOOST),
  // then unconditionally releases ImageBitmap, zeroes canvas dimensions, and clears input.
  // Never persists, uploads, or forwards the image to + Manual Add.
  const handleScanStillPhoto = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file || !workerRef.current) {
        if (stillPhotoInputRef.current) {
          stillPhotoInputRef.current.value = '';
        }
        return;
      }

      setStillPhotoBusy(true);
      setStillPhotoFeedback(null);
      let bitmap: ImageBitmap | null = null;
      let tempCanvas: HTMLCanvasElement | null = null;

      try {
        bitmap = await createImageBitmap(file);
        const maxDim = 1600;
        const scale = Math.min(
          1,
          maxDim / Math.max(bitmap.width, bitmap.height)
        );
        const targetW = Math.max(1, Math.round(bitmap.width * scale));
        const targetH = Math.max(1, Math.round(bitmap.height * scale));

        tempCanvas = document.createElement('canvas');
        tempCanvas.width = targetW;
        tempCanvas.height = targetH;
        const ctx = tempCanvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          throw new Error('Canvas 2D context unavailable');
        }
        ctx.drawImage(bitmap, 0, 0, targetW, targetH);

        const imgData = ctx.getImageData(0, 0, targetW, targetH);
        const reqId = ++workerReqIdRef.current;

        const symbols = await new Promise<DecodedBarcodeSymbol[]>((resolve) => {
          const timeoutId = setTimeout(() => {
            stillPhotoResolversRef.current.delete(reqId);
            resolve([]);
          }, 8000);

          stillPhotoResolversRef.current.set(reqId, (resSymbols) => {
            clearTimeout(timeoutId);
            resolve(resSymbols);
          });

          const reqPayload: BarcodeWorkerDecodeRequest = {
            type: 'DECODE',
            requestId: reqId,
            buffer: imgData.data.buffer,
            width: targetW,
            height: targetH,
            roiOffsetX: 0,
            roiOffsetY: 0,
            passMode: 'BOOST',
            allowMirrorFallback: false,
            forceEnhancement: true,
          };
          workerRef.current?.postMessage(reqPayload, [imgData.data.buffer]);
        });

        if (symbols.length === 0) {
          setStillPhotoFeedback(d.stillPhotoNoMatch);
        } else {
          for (const sym of symbols) {
            if (isRemoteCompanionMode) {
              broadcastRemoteBarcode(sym.text, sym.format);
            } else {
              void stageAndResolveBarcode(sym.text, sym.format);
            }
          }
        }
      } catch {
        setStillPhotoFeedback(d.stillPhotoNoMatch);
      } finally {
        if (bitmap) {
          try {
            bitmap.close();
          } catch {
            // ignore already closed bitmap
          }
          bitmap = null;
        }
        if (tempCanvas) {
          tempCanvas.width = 0;
          tempCanvas.height = 0;
          tempCanvas = null;
        }
        if (stillPhotoInputRef.current) {
          stillPhotoInputRef.current.value = '';
        }
        setStillPhotoBusy(false);
      }
    },
    [
      broadcastRemoteBarcode,
      d.stillPhotoNoMatch,
      isRemoteCompanionMode,
      stageAndResolveBarcode,
    ]
  );

  // Derived QR SVG geometry for Desktop Phone Bridge
  const bridgePairUrl = bridgeSession?.pairUrl;
  const bridgeQrData = useMemo(() => {
    if (!bridgePairUrl) return null;
    try {
      const matrix = generateQrMatrix(bridgePairUrl);
      const quiet = 4;
      const dim = matrix.length + quiet * 2;
      const pathD = generateQrPathD(matrix);
      return { dim, quiet, pathD };
    } catch {
      return null;
    }
  }, [bridgePairUrl]);

  // Derived: Pin INVENTORY_MATCH cards to top of the staging tray
  const sortedStagedBarcodes = useMemo(() => {
    const rank = (status: StagedBarcodeStatus) => {
      if (status === 'INVENTORY_MATCH') return 0;
      if (status === 'PUBLIC_MATCH') return 1;
      if (status === 'CHECKING') return 2;
      return 3;
    };
    return [...detectedBarcodes].sort((a, b) => {
      const rDiff = rank(a.status) - rank(b.status);
      if (rDiff !== 0) return rDiff;
      return a.detectedAt - b.detectedAt;
    });
  }, [detectedBarcodes]);

  const inventoryMatchEntries = useMemo(
    () => sortedStagedBarcodes.filter((e) => e.status === 'INVENTORY_MATCH'),
    [sortedStagedBarcodes]
  );

  const newBarcodeEntries = useMemo(
    () => sortedStagedBarcodes.filter((e) => e.status !== 'INVENTORY_MATCH'),
    [sortedStagedBarcodes]
  );

  // Smart Default Single-Barcode Selection (prefers 1D EAN/UPC/Code-128 over QR/URLs)
  const effectiveSelectedNewBarcode = useMemo(() => {
    if (newBarcodeEntries.length === 0) return null;
    if (
      selectedNewBarcode &&
      newBarcodeEntries.some((e) => e.code === selectedNewBarcode)
    ) {
      return selectedNewBarcode;
    }
    const ranked = [...newBarcodeEntries].sort(
      (a, b) => getNewBarcodePriorityScore(b) - getNewBarcodePriorityScore(a)
    );
    return ranked[0]?.code || null;
  }, [newBarcodeEntries, selectedNewBarcode]);

  const selectedNewEntry = useMemo(
    () =>
      newBarcodeEntries.find((e) => e.code === effectiveSelectedNewBarcode) ||
      null,
    [newBarcodeEntries, effectiveSelectedNewBarcode]
  );

  // Explicit "Add New Item (Pre-Filled)" transition using strictly the ONE selected barcode
  const handleProceedToAddNewItem = (
    targetEntry?: StagedBarcodeEntry | null
  ) => {
    const entry = targetEntry || selectedNewEntry;
    if (!entry) return;

    stopDesktopPhoneBridge();
    setCameraPaused(true);
    setLinkPickerOpen(false);
    setLinkError(null);

    const parsedIkea = entry.ikeaMetadata
      ? null
      : parseIkeaBarcode(entry.code);
    const isIkeaDetected = Boolean(
      entry.ikeaMetadata ||
        parsedIkea?.isIkea ||
        entry.classification === 'IKEA_ARTICLE' ||
        entry.classification === 'IKEA_CARTON'
    );

    const nextBarcode =
      entry.ikeaMetadata?.rawArticle ||
      parsedIkea?.articleRaw ||
      unwrapGtin14ToEan13(entry.code) ||
      entry.code;
    setRegBarcode(nextBarcode);

    if (isIkeaDetected) {
      const nextIkeaSku = computeNextIkeaSku(catalogItems);
      setRegIsIkea(true);
      setAutoGeneratedIkeaSku(nextIkeaSku);
      setRegLegacyCode(nextIkeaSku);
      setRegProductDomain('FURNISHING_AND_EQUIPMENT');
      setRegAttributes({
        ikea_article_no:
          entry.ikeaMetadata?.articleNumber ||
          parsedIkea?.articleFormatted ||
          nextBarcode,
        ...(entry.ikeaMetadata?.supplierId || parsedIkea?.supplierId
          ? {
              ikea_supplier_id:
                entry.ikeaMetadata?.supplierId || parsedIkea?.supplierId,
            }
          : {}),
        ...(entry.ikeaMetadata?.productionWeek || parsedIkea?.productionWeek
          ? {
              ikea_prod_week:
                entry.ikeaMetadata?.productionWeek ||
                parsedIkea?.productionWeek,
            }
          : {}),
      });
    } else {
      setRegIsIkea(false);
      setAutoGeneratedIkeaSku(null);
      setRegLegacyCode('');
      setRegAttributes({});
      if (entry.suggestedDomain) {
        setRegProductDomain(entry.suggestedDomain);
      }
    }

    setRegNameTr(entry.publicSuggestion?.name || '');
    setRegNameEn(entry.publicSuggestion?.name || '');
    setRegBrandModel(
      entry.publicSuggestion?.brand || (isIkeaDetected ? 'IKEA' : '')
    );
    setRegSpec(entry.publicSuggestion?.specification || '');
    setRegProductUrl(entry.ikeaMetadata?.productUrl || '');
    setExternalSuggestionSource(entry.publicSuggestion?.source || null);
    setExternalLookupMissed(
      entry.status === 'UNLISTED' && !entry.publicSuggestion?.source
    );
    setRegRefPhoto(null);
    setRegError(null);
    setRegSuccessMessage(null);
    setRegFormKey((k) => k + 1);
    setActiveMode('MANUAL_ADD');
    setIsRegistering(true);

    if (entry.status === 'CHECKING' && isEligibleForExternalLookup(entry.code)) {
      void triggerManualExternalLookup(entry.code);
    }
  };

  const canModifyDepotCatalog =
    canEditDepotStock(currentRole) || currentRole === 'TECH_OFFICE_MANAGER';

  const linkableCatalogResults = useMemo(() => {
    const q = linkSearchQuery.trim().toLowerCase();
    const list = q
      ? catalogItems.filter(
          (c) =>
            c.item_name_tr.toLowerCase().includes(q) ||
            (c.item_name_en && c.item_name_en.toLowerCase().includes(q)) ||
            (c.legacy_code && c.legacy_code.toLowerCase().includes(q)) ||
            (c.category && c.category.toLowerCase().includes(q)) ||
            (c.brand_model && c.brand_model.toLowerCase().includes(q))
        )
      : catalogItems;
    return list.slice(0, 12);
  }, [catalogItems, linkSearchQuery]);

  const handleLinkBarcodeToItem = async (
    targetItem: InventoryCatalogItem,
    barcodeToLink: string
  ) => {
    if (!canModifyDepotCatalog || linkingBarcode) return;
    setLinkingBarcode(true);
    setLinkError(null);
    try {
      const res = await fetch('/api/depot/catalog', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'LINK_BARCODE',
          item_id: targetItem.item_id,
          barcode: barcodeToLink,
          actor_role: currentRole,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        item?: InventoryCatalogItem;
        error?: string;
      };
      if (!res.ok || !data.item) {
        setLinkError(
          data.error ||
            (lang === 'tr'
              ? 'Barkod eşleştirilemedi.'
              : 'Failed to link barcode.')
        );
        return;
      }

      const updatedItem = data.item;
      const matchKey = barcodeToLink.trim().toLowerCase();
      setDetectedBarcodes((prev) =>
        prev.map((e) =>
          e.code.toLowerCase() === matchKey
            ? {
                ...e,
                status: 'INVENTORY_MATCH',
                classification: 'INVENTORY_MATCH',
                inventoryItem: updatedItem,
              }
            : e
        )
      );
      setLinkPickerOpen(false);
      setLinkSearchQuery('');
      await onCatalogRefresh?.();
      playBeep();
      onShowToast?.(
        d.linkSuccessTitle,
        `${updatedItem.legacy_code} • ${lang === 'tr' ? updatedItem.item_name_tr : updatedItem.item_name_en || updatedItem.item_name_tr}`
      );
    } catch (err: unknown) {
      setLinkError(err instanceof Error ? err.message : String(err));
    } finally {
      setLinkingBarcode(false);
    }
  };

  // Switch to blank Manual Add mode
  const handleSwitchToManualAdd = () => {
    stopDesktopPhoneBridge();
    setCameraPaused(true);
    setActiveMode('MANUAL_ADD');
    setIsRegistering(true);
    setRegError(null);
    setRegSuccessMessage(null);
  };

  // Switch back to Scan / Lookup mode
  const handleSwitchToScanLookup = () => {
    setActiveMode('SCAN_LOOKUP');
    setIsRegistering(false);
    setCameraPaused(false);
    setRegError(null);
  };

  // Handle Manual Lookup Input -> stages into the tray (or broadcasts in remote mode)
  const handleManualSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = manualInput.trim();
    if (!clean) return;
    if (isRemoteCompanionMode) {
      broadcastRemoteBarcode(clean, 'MANUAL');
    } else {
      void stageAndResolveBarcode(clean, 'MANUAL');
    }
    setManualInput('');
  };

  // Handle Optional Reference Photo Compression from Local Device Picker
  const handleSelectReferencePhoto = async (
    e: React.ChangeEvent<HTMLInputElement>,
    source: MediaSourceType
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setRegPhotoSource(source);
    setRegPhotoCompressing(true);
    setRegError(null);

    try {
      const compressed = await compressImageToWebP(file, 1024, 0.78);
      if (regRefPhoto?.previewUrl) {
        URL.revokeObjectURL(regRefPhoto.previewUrl);
      }
      setRegRefPhoto(compressed);
    } catch (err: unknown) {
      setRegError(err instanceof Error ? err.message : String(err));
    } finally {
      setRegPhotoCompressing(false);
    }
  };

  // Handle Submission of New Item Form via POST /api/depot/catalog (+ optional POST /api/depot/media)
  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regNameTr.trim() || !regUnit.trim() || !regCategory.trim()) return;

    setRegSubmitting(true);
    setRegError(null);
    setRegSuccessMessage(null);

    try {
      const targetDepot =
        regProductDomain === 'CONSTRUCTION_MATERIALS'
          ? 'DEPOT-PRJ02-CONST'
          : 'DEPOT-PRJ02-MAIN';

      const serializedAttributes =
        regAttributes && Object.keys(regAttributes).length > 0
          ? regAttributes
          : null;

      const res = await fetch('/api/depot/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actor_role: currentRole,
          project_id: regProjectId,
          product_domain: regProductDomain,
          depot_id: depotLocations.some((dl) => dl.depot_id === targetDepot)
            ? targetDepot
            : activeDepotId,
          category: regCategory.trim(),
          subcategory: regSubcategory.trim() || null,
          item_name_tr: regNameTr.trim(),
          item_name_en: regNameEn.trim() || regNameTr.trim(),
          unit_of_measure: regUnit.trim(),
          barcode_ean: regBarcode.trim() || null,
          legacy_code: regLegacyCode.trim() || null,
          is_ikea: regIsIkea,
          brand_model: regBrandModel.trim() || null,
          supplier_name: regSupplier.trim() || null,
          base_cost_gbp: Number(
            convertCurrencyToGbp(
              Number(regBaseCostEur) || 0,
              regSourceCurrency.trim() || 'GBP',
              rates
            ).toFixed(4)
          ),
          base_cost_eur: Number(
            convertCurrencyFromGbp(
              convertCurrencyToGbp(
                Number(regBaseCostEur) || 0,
                regSourceCurrency.trim() || 'GBP',
                rates
              ),
              'EUR',
              rates
            ).toFixed(4)
          ),
          source_unit_price: Number(regBaseCostEur) || 0,
          source_currency: regSourceCurrency.trim() || 'GBP',
          fx_rate_to_gbp:
            rates[normalizeDisplayCurrency(regSourceCurrency)] ?? 1,
          fx_source: fxSource,
          commercial_markup_pct: Number(regMarkupPct) || 15,
          packaging_unit_type: regPackagingType,
          set_piece_count:
            regPackagingType === 'ATOMIC_SET'
              ? Math.max(2, Number(regPieceCount) || 2)
              : 1,
          is_trackable_asset: regIsTrackable,
          serial_number: regSerialNo.trim() || null,
          warranty_expiry_date: regWarrantyDate || null,
          product_url: regProductUrl.trim() || null,
          specification: regSpec.trim() || null,
          attributes: serializedAttributes,
          initial_qty: Math.max(0, Number(regInitialQty) || 0),
          irsaliye_number: regIrsaliye.trim() || null,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setRegError(
          data.error ||
            (lang === 'tr'
              ? 'Kayıt sırasında hata oluştu.'
              : 'Failed to register item.')
        );
        setRegSubmitting(false);
        return;
      }

      let createdItem = data.item as InventoryCatalogItem;
      let createdBalance = data.balance as DepotStockBalance;
      let createdTx = (data.transaction as DepotTransaction) || null;
      const createdAsset = (data.asset as AssetRegisterItem) || null;

      // Milestone v3.0.6 / v3.1.5: Upload optional Inbound / Opening Stock Receipt (WebP photo or PDF) for ANY item
      if (regReceiptFile && createdItem?.item_id) {
        try {
          let fileToUpload: Blob = regReceiptFile;
          if (regReceiptFile.type.startsWith('image/')) {
            const compressed = await compressImageToWebP(
              regReceiptFile,
              1280,
              0.8
            );
            fileToUpload = compressed.file;
          }
          const receiptFormData = new FormData();
          receiptFormData.append(
            'purpose',
            createdTx?.transaction_id ? 'OPENING_STOCK_RECEIPT' : 'ITEM_RECEIPT'
          );
          receiptFormData.append('catalog_item_id', createdItem.item_id);
          if (createdTx?.transaction_id) {
            receiptFormData.append('transaction_id', createdTx.transaction_id);
          }
          receiptFormData.append(
            'depot_id',
            createdBalance?.depot_id || activeDepotId
          );
          if (regIrsaliye.trim()) {
            receiptFormData.append('ref_number', regIrsaliye.trim());
          }
          receiptFormData.append('actor_role', currentRole);
          receiptFormData.append(
            'file',
            fileToUpload,
            regReceiptFile.name || 'opening-stock-receipt'
          );

          const receiptRes = await fetch('/api/depot/media', {
            method: 'POST',
            body: receiptFormData,
          });
          if (receiptRes.ok) {
            const receiptData = (await receiptRes.json()) as {
              receipt_document_url?: string | null;
              transaction?: DepotTransaction | null;
            };
            if (receiptData.transaction) {
              createdTx = receiptData.transaction;
            } else if (receiptData.receipt_document_url && createdTx) {
              createdTx = {
                ...createdTx,
                receipt_document_url: receiptData.receipt_document_url,
                delivery_confirmed: true,
                has_missing_docs: false,
              };
            }
          }
        } catch {
          // Non-fatal: item remains flagged as missing receipt until attached
        }
      }

      // Milestone v2.9.0: Automatically upload optional Reference Photo right after item creation
      if (regRefPhoto?.file && createdItem?.item_id) {
        try {
          const mediaFormData = new FormData();
          mediaFormData.append('catalog_item_id', createdItem.item_id);
          mediaFormData.append('source_type', regPhotoSource);
          mediaFormData.append('set_primary', 'true');
          mediaFormData.append('actor_role', currentRole);
          mediaFormData.append('file', regRefPhoto.file);

          const mediaRes = await fetch('/api/depot/media', {
            method: 'POST',
            body: mediaFormData,
          });
          if (mediaRes.ok) {
            const mediaData = (await mediaRes.json()) as {
              primary_image_url?: string | null;
            };
            if (mediaData.primary_image_url) {
              createdItem = {
                ...createdItem,
                primary_image_url: mediaData.primary_image_url,
              };
              createdBalance = {
                ...createdBalance,
                catalog_item: createdItem,
              };
            }
          }
        } catch {
          // Non-fatal if optional photo upload fails after item creation
        }
      }

      onItemRegistered?.(
        createdItem,
        createdBalance,
        createdTx,
        createdAsset
      );
      await onCatalogRefresh?.();

      playBeep();
      const successTitle =
        lang === 'tr'
          ? 'Malzeme Kataloğa ve Depoya Eklendi'
          : 'Material Registered in Catalog & Depot';
      const successSub = `${createdItem.legacy_code} • ${createdItem.item_name_tr}`;

      onShowToast?.(successTitle, successSub);
      setRegSuccessMessage(`${successTitle}: ${successSub}`);

      // Upgrade the registered barcode in the staging tray to INVENTORY_MATCH
      const registeredCode = (
        createdItem.barcode_ean ||
        createdItem.legacy_code ||
        ''
      ).trim();
      if (registeredCode) {
        const key = registeredCode.toLowerCase();
        seenCodesRef.current.add(key);
        setDetectedBarcodes((prev) => {
          const exists = prev.some((e) => e.code.toLowerCase() === key);
          if (exists) {
            return prev.map((e) =>
              e.code.toLowerCase() === key
                ? {
                    ...e,
                    status: 'INVENTORY_MATCH',
                    inventoryItem: createdItem,
                    inventoryAsset: createdAsset || undefined,
                  }
                : e
            );
          }
          return [
            {
              code: registeredCode,
              format: 'REGISTERED',
              status: 'INVENTORY_MATCH',
              inventoryItem: createdItem,
              inventoryAsset: createdAsset || undefined,
              detectedAt: Date.now(),
            },
            ...prev.slice(0, MAX_STAGED_BARCODES - 1),
          ];
        });
      }

      setRegAttributes({});
      setRegIsIkea(false);
      setAutoGeneratedIkeaSku(null);
      setRegReceiptFile(null);
      if (regRefPhoto?.previewUrl) {
        URL.revokeObjectURL(regRefPhoto.previewUrl);
      }
      setRegRefPhoto(null);
      setRegFormKey((k) => k + 1);
      setIsRegistering(false);
      setActiveMode('SCAN_LOOKUP');
      setCameraPaused(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setRegError(msg);
    } finally {
      setRegSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const dynamicCategories = Array.from(
    new Set([
      ...d.categories,
      ...catalogItems
        .map((c) => c.category)
        .filter((cat): cat is string => Boolean(cat)),
    ])
  );

  const projectOptions =
    portfolioProjects.length > 0
      ? portfolioProjects
      : [{ project_id: 'PRJ-02', project_name: 'Caesar Resort & Spa' }];

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center md:p-4 bg-slate-900/80 backdrop-blur-sm animate-fade-in font-sans">
      <div className="relative w-full md:w-[calc(100vw-1rem)] md:max-w-2xl bg-white dark:bg-[#0f172a] rounded-t-2xl md:rounded-2xl shadow-2xl border-t md:border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90dvh]">
        {/* Mobile Bottom-Sheet Drag Handle Pill */}
        <div className="md:hidden flex justify-center pt-2.5 pb-1 bg-slate-50 dark:bg-slate-900/60">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Sticky Modal Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 shrink-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center border border-blue-500/20 shrink-0">
              <svg
                className="w-5 h-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white uppercase tracking-wide truncate">
                  {d.title}
                </h2>
                {engineStatus === 'READY' && (
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800 flex items-center gap-1 shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    WASM Ready
                  </span>
                )}
              </div>
              <p className="text-[11px] font-light text-slate-500 dark:text-slate-400 truncate">
                {d.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              stopDesktopPhoneBridge();
              onClose();
            }}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            title={common.close}
          >
            <svg
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        {/* Remote Phone Companion Banner OR Top Dual-Mode Switcher */}
        {isRemoteCompanionMode && remoteBridge ? (
          <div className="px-4 sm:px-5 pt-3 bg-white dark:bg-[#0f172a] shrink-0">
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    remoteConnected
                      ? 'bg-emerald-500 animate-pulse'
                      : 'bg-amber-500 animate-ping'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300 uppercase tracking-wide">
                    {d.remoteConnectedBanner}
                  </div>
                  {remoteBridge.hostEmail && (
                    <div className="text-[11px] font-light text-emerald-700/80 dark:text-emerald-400/80 truncate">
                      {d.remoteHostLabel} {remoteBridge.hostEmail}
                    </div>
                  )}
                </div>
              </div>
              <div className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0">
                {d.remoteSentCountLabel} {remoteSentCount}
              </div>
            </div>
          </div>
        ) : (
          <div className="px-4 sm:px-5 pt-3 bg-white dark:bg-[#0f172a] shrink-0">
            <div className="grid grid-cols-2 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={handleSwitchToScanLookup}
                className={`min-h-[42px] py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  activeMode === 'SCAN_LOOKUP' && !isRegistering
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {d.tabScanLookup}
              </button>
              <button
                type="button"
                onClick={handleSwitchToManualAdd}
                className={`min-h-[42px] py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  activeMode === 'MANUAL_ADD' || isRegistering
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                + {d.tabManualAdd}
              </button>
            </div>
          </div>
        )}

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* ========================================================= */}
          {/* SCAN / LOOKUP VIEWPORT + MULTI-CAMERA & PHONE BRIDGE      */}
          {/* ========================================================= */}
          {!isRegistering && activeMode === 'SCAN_LOOKUP' && (
            <div className="space-y-3">
              {/* Shared Hidden File Input for Ephemeral Zero-Storage Photo Decode */}
              <input
                ref={stillPhotoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleScanStillPhoto(e)}
              />

              {/* DESKTOP (md:+): Single-Row Balanced Control Bar (Zero Wrapping) */}
              <div className="hidden md:flex items-center justify-between gap-3 text-xs">
                {!phoneBridgeActive ? (
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          cameraPaused
                            ? 'bg-slate-400'
                            : 'bg-emerald-500 animate-pulse'
                        }`}
                      />
                      {cameraPaused
                        ? d.cameraPausedLabel
                        : videoDevices.length > 1
                        ? d.cameraSelect
                        : lang === 'tr'
                        ? 'Kamera Aktif'
                        : 'Active Camera'}
                    </span>

                    {videoDevices.length >= 2 && (
                      <>
                        <select
                          value={selectedDeviceId}
                          onChange={(e) => handleCameraChange(e.target.value)}
                          className="h-10 max-w-[180px] px-3 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 focus:outline-hidden cursor-pointer truncate"
                        >
                          {videoDevices.map((dev, idx) => (
                            <option key={dev.deviceId || idx} value={dev.deviceId}>
                              {dev.label ||
                                (lang === 'tr'
                                  ? `Kamera ${idx + 1}`
                                  : `Camera ${idx + 1}`)}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={handleFlipCamera}
                          title={d.btnFlipCamera}
                          aria-label={d.btnFlipCamera}
                          className="h-10 w-10 shrink-0 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer flex items-center justify-center"
                        >
                          <SwitchCamera className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border whitespace-nowrap ${
                        phoneConnected
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                          : 'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          phoneConnected
                            ? 'bg-emerald-500 animate-pulse'
                            : 'bg-amber-500 animate-ping'
                        }`}
                      />
                      {phoneConnected ? d.bridgeConnected : d.bridgeWaiting}
                    </span>
                  </div>
                )}

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={stillPhotoBusy || engineStatus !== 'READY'}
                    onClick={() => stillPhotoInputRef.current?.click()}
                    title={d.uploadPhotoEphemeralHint}
                    className="h-10 px-3 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {stillPhotoBusy
                        ? d.stillPhotoDecoding
                        : d.btnScanStillPhoto}
                    </span>
                  </button>

                  {!isRemoteCompanionMode && (
                    <button
                      type="button"
                      onClick={() => {
                        if (phoneBridgeActive) {
                          stopDesktopPhoneBridge();
                        } else {
                          void startDesktopPhoneBridge();
                        }
                      }}
                      className={`h-10 px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                        phoneBridgeActive
                          ? 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600'
                          : 'bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                      }`}
                    >
                      <Smartphone className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {phoneBridgeActive
                          ? d.btnUseLocalCamera
                          : d.btnUsePhoneCamera}
                      </span>
                    </button>
                  )}

                  {!phoneBridgeActive && (
                    <button
                      type="button"
                      onClick={() => setCameraPaused((prev) => !prev)}
                      className={`h-10 px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                        cameraPaused
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                          : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {cameraPaused ? (
                        <Play className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Pause className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {cameraPaused ? d.btnResumeCamera : d.btnPauseCamera}
                      </span>
                    </button>
                  )}

                  {!isRemoteCompanionMode && detectedBarcodes.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearTray}
                      className="h-10 px-3 rounded-xl text-xs font-bold bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{d.btnClearTray}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Desktop QR Pairing Panel OR Full-Width Camera Viewfinder */}
              {phoneBridgeActive ? (
                <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-slate-50 dark:bg-slate-900/80 p-4 sm:p-5 flex flex-col sm:flex-row items-center gap-5">
                  {/* Crisp Zero-Dependency QR SVG */}
                  <div className="w-44 h-44 shrink-0 rounded-2xl bg-white p-2.5 border border-slate-200 shadow-sm flex items-center justify-center">
                    {bridgeLoading ? (
                      <span className="text-[11px] font-light text-slate-500 text-center">
                        {d.bridgeCreating}
                      </span>
                    ) : bridgeQrData ? (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox={`0 0 ${bridgeQrData.dim} ${bridgeQrData.dim}`}
                        className="w-full h-full"
                        shapeRendering="crispEdges"
                        role="img"
                        aria-label={d.bridgeTitle}
                      >
                        <rect
                          width={bridgeQrData.dim}
                          height={bridgeQrData.dim}
                          fill="#ffffff"
                        />
                        <g
                          transform={`translate(${bridgeQrData.quiet},${bridgeQrData.quiet})`}
                        >
                          <path d={bridgeQrData.pathD} fill="#0f172a" />
                        </g>
                      </svg>
                    ) : (
                      <span className="text-[11px] font-bold text-rose-500 text-center">
                        {bridgeError || d.bridgeError}
                      </span>
                    )}
                  </div>

                  {/* Pairing Instructions & Controls */}
                  <div className="flex-1 min-w-0 space-y-3 text-center sm:text-left">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wide">
                        {d.bridgeTitle}
                      </h3>
                      <p className="text-xs font-light text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                        {d.bridgeSubtitle}
                      </p>
                    </div>

                    {bridgeSession && (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                        <span className="text-[10px] font-bold uppercase text-slate-400">
                          {d.bridgePairingCode}:
                        </span>
                        <span className="font-mono font-bold tracking-widest text-blue-600 dark:text-blue-400">
                          {bridgeSession.pairingCode}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                      <button
                        type="button"
                        disabled={!bridgeSession?.pairUrl}
                        onClick={() => void handleCopyBridgeUrl()}
                        className="min-h-[40px] h-10 px-3.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors cursor-pointer"
                      >
                        {bridgeCopied ? d.bridgeCopied : d.bridgeCopyLink}
                      </button>
                      <button
                        type="button"
                        disabled={bridgeLoading}
                        onClick={() => void startDesktopPhoneBridge()}
                        className="min-h-[40px] h-10 px-3.5 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        <span>{d.bridgeRegenerate}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  className={`relative w-full rounded-xl overflow-hidden aspect-video max-h-[300px] md:max-h-[400px] bg-black flex items-center justify-center border-2 transition-all ${
                    scanFlash
                      ? 'border-emerald-400 shadow-[0_0_20px_rgba(52,211,153,0.6)]'
                      : 'border-slate-800'
                  }`}
                >
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className="w-full h-full object-cover"
                  />

                  <canvas
                    ref={canvasOverlayRef}
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  />

                  {/* High-Contrast Center ROI Corner Brackets + Subtle Exterior Scrim */}
                  {!cameraPaused && !cameraError && (
                    <div className="absolute inset-0 pointer-events-none flex items-center justify-center overflow-hidden">
                      <div className="w-4/5 h-3/5 relative rounded-lg shadow-[0_0_0_9999px_rgba(2,6,23,0.48)]">
                        <span className="absolute top-0 left-0 w-6 h-6 border-t-[3px] border-l-[3px] border-white rounded-tl-md drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]" />
                        <span className="absolute top-0 right-0 w-6 h-6 border-t-[3px] border-r-[3px] border-white rounded-tr-md drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]" />
                        <span className="absolute bottom-0 left-0 w-6 h-6 border-b-[3px] border-l-[3px] border-white rounded-bl-md drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]" />
                        <span className="absolute bottom-0 right-0 w-6 h-6 border-b-[3px] border-r-[3px] border-white rounded-br-md drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]" />
                        <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-px bg-gradient-to-r from-transparent via-blue-400/90 to-transparent shadow-[0_0_8px_rgba(96,165,250,0.9)]" />
                        <div className="absolute -top-6 left-0 right-0 text-center">
                          <span className="text-[10px] font-bold uppercase tracking-widest text-white bg-slate-950/85 px-2.5 py-0.5 rounded-md border border-white/15">
                            {d.alignHelp}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {cameraPaused && (
                    <div className="absolute inset-0 bg-slate-950/85 flex flex-col items-center justify-center p-4 text-center space-y-2.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
                        <Pause className="w-3.5 h-3.5" />
                        <span>{d.cameraPausedLabel}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setCameraPaused(false)}
                        className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{d.btnResumeCamera}</span>
                      </button>
                    </div>
                  )}

                  {cameraError && !cameraPaused && (
                    <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center p-6 text-center">
                      <span className="text-rose-400 font-bold text-sm mb-1">
                        {cameraError}
                      </span>
                      <p className="text-xs font-light text-slate-400 max-w-sm">
                        {d.cameraUnavailable}
                      </p>
                    </div>
                  )}

                  {showDesktopHint &&
                    !cameraPaused &&
                    !cameraError &&
                    detectedBarcodes.length === 0 && (
                      <div className="hidden md:flex absolute bottom-2.5 inset-x-4 justify-center pointer-events-none">
                        <span className="px-3 py-1 rounded-full bg-slate-950/90 backdrop-blur-xs border border-white/20 text-[11px] font-light text-slate-100 shadow-sm">
                          {d.desktopWebcamHint}
                        </span>
                      </div>
                    )}
                </div>
              )}

              {/* MOBILE (< md): Compact Camera Switcher + 2-Column Action Row Below Viewfinder */}
              <div className="md:hidden space-y-2">
                {videoDevices.length >= 2 && !phoneBridgeActive && (
                  <div className="flex items-center gap-2">
                    <select
                      value={selectedDeviceId}
                      onChange={(e) => handleCameraChange(e.target.value)}
                      className="flex-1 h-10 px-3 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 focus:outline-hidden truncate"
                    >
                      {videoDevices.map((dev, idx) => (
                        <option key={dev.deviceId || idx} value={dev.deviceId}>
                          {dev.label ||
                            (lang === 'tr'
                              ? `Kamera ${idx + 1}`
                              : `Camera ${idx + 1}`)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleFlipCamera}
                      title={d.btnFlipCamera}
                      aria-label={d.btnFlipCamera}
                      className="h-10 w-10 shrink-0 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 flex items-center justify-center cursor-pointer"
                    >
                      <SwitchCamera className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCameraPaused((prev) => !prev)}
                    className={`h-10 px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                      cameraPaused
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                        : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {cameraPaused ? (
                      <Play className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Pause className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {cameraPaused ? d.btnResumeCamera : d.btnPauseCamera}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={stillPhotoBusy || engineStatus !== 'READY'}
                    onClick={() => stillPhotoInputRef.current?.click()}
                    title={d.uploadPhotoEphemeralHint}
                    className="h-10 px-3 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {stillPhotoBusy
                        ? d.stillPhotoDecoding
                        : d.btnScanStillPhoto}
                    </span>
                  </button>
                </div>

                {!isRemoteCompanionMode && detectedBarcodes.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearTray}
                    className="w-full h-10 px-3 rounded-xl text-xs font-bold bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{d.btnClearTray}</span>
                  </button>
                )}
              </div>

              <p className="text-[11px] font-light text-slate-400 dark:text-slate-500">
                {d.uploadPhotoEphemeralHint}
              </p>

              {stillPhotoFeedback && (
                <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] font-bold text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
                  <span>{stillPhotoFeedback}</span>
                  <button
                    type="button"
                    onClick={() => setStillPhotoFeedback(null)}
                    className="text-xs font-bold px-1.5 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Manual Lookup Input / USB Barcode Scanner Field */}
              <form
                onSubmit={handleManualSearch}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder={d.manualPlaceholder}
                  className="flex-1 min-h-[44px] h-11 sm:h-10 px-3.5 py-2 rounded-xl text-xs font-light font-mono border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="submit"
                  disabled={
                    !manualInput.trim() ||
                    (!isRemoteCompanionMode &&
                      detectedBarcodes.length >= MAX_STAGED_BARCODES)
                  }
                  className="min-h-[44px] h-11 sm:h-10 px-5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer"
                >
                  {d.btnSearch}
                </button>
              </form>

              {/* Remote Phone Camera Mode: Sent-to-Desktop Confirmation Panel */}
              {isRemoteCompanionMode ? (
                <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-2.5">
                  <p className="text-xs font-light text-slate-600 dark:text-slate-300">
                    {d.remoteHint}
                  </p>
                  {remoteLastSent && (
                    <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800">
                      <span className="font-mono text-xs font-bold text-slate-900 dark:text-white break-all">
                        {remoteLastSent.code}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white shrink-0">
                        ✓ {d.remoteSentBadge}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* Success Banner if newly registered */}
                  {regSuccessMessage && (
                    <div className="p-3 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 rounded-xl flex items-center space-x-2 text-emerald-800 dark:text-emerald-300 text-xs font-bold">
                      <svg
                        className="w-4 h-4 shrink-0 text-emerald-600"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="2"
                          d="M5 13l4 4L19 7"
                        />
                      </svg>
                      <span>{regSuccessMessage}</span>
                    </div>
                  )}

                  {/* ========================================================= */}
                  {/* MILESTONE v2.9.1: MULTI-BARCODE SESSION STAGING TRAY      */}
                  {/* ========================================================= */}
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center space-x-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                          {d.trayTitle}
                        </span>
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {detectedBarcodes.length}/{MAX_STAGED_BARCODES}
                        </span>
                      </div>
                      {detectedBarcodes.length >= MAX_STAGED_BARCODES && (
                        <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                          {d.trayMaxReached}
                        </span>
                      )}
                    </div>

                    {/* Guardrail 1: Inventory Collision Warning when existing match + new codes coexist */}
                    {inventoryMatchEntries.length > 0 &&
                      newBarcodeEntries.length > 0 && (
                        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-[11px] font-bold text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
                          <Info className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{d.inventoryCollisionWarning}</span>
                        </div>
                      )}

                    {/* Guardrail 2: Single-Barcode Selection Banner when > 1 new barcode is staged */}
                    {newBarcodeEntries.length > 1 && (
                      <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[11px] font-bold text-amber-800 dark:text-amber-300 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{d.multiBarcodeGuardrail}</span>
                      </div>
                    )}

                    {sortedStagedBarcodes.length === 0 ? (
                      <p className="text-xs font-light text-slate-400 text-center py-4">
                        {d.trayEmptyHint}
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {sortedStagedBarcodes.map((entry) => {
                          // -------------------------------------------------------
                          // CARD TYPE 1: EXISTING SUPABASE INVENTORY (EMERALD GREEN)
                          // -------------------------------------------------------
                          if (
                            entry.status === 'INVENTORY_MATCH' &&
                            entry.inventoryItem
                          ) {
                            const invItem = entry.inventoryItem;
                            const matchedBal = stockBalances.find(
                              (b) => b.catalog_item_id === invItem.item_id
                            );
                            const qty = matchedBal
                              ? matchedBal.quantity_on_hand
                              : 0;

                            return (
                              <div
                                key={entry.code}
                                className="rounded-xl border-2 border-emerald-500/50 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2.5 shadow-2xs"
                              >
                                <div className="flex items-start justify-between gap-2.5">
                                  <div className="flex items-start gap-2.5 min-w-0">
                                    {invItem.primary_image_url ? (
                                      <img
                                        src={invItem.primary_image_url}
                                        alt={invItem.item_name_tr}
                                        loading="lazy"
                                        decoding="async"
                                        className="w-11 h-11 rounded-lg object-cover shrink-0 border border-emerald-500/30 bg-white dark:bg-slate-900"
                                      />
                                    ) : (
                                      <div className="w-11 h-11 rounded-lg shrink-0 border border-emerald-500/30 bg-emerald-100/70 dark:bg-emerald-900/40 flex items-center justify-center text-emerald-700 dark:text-emerald-400">
                                        <svg
                                          className="w-5 h-5"
                                          fill="none"
                                          stroke="currentColor"
                                          viewBox="0 0 24 24"
                                        >
                                          <path
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                            strokeWidth="2"
                                            d="M5 13l4 4L19 7"
                                          />
                                        </svg>
                                      </div>
                                    )}

                                    <div className="min-w-0">
                                      <div className="flex items-center flex-wrap gap-1.5">
                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white">
                                          ✓ {d.badgeInventoryMatch}
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-white/80 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                          {formatBarcodeTypeLabel(entry.format)}
                                        </span>
                                        <span className="text-[11px] font-mono font-bold text-emerald-800 dark:text-emerald-300 break-all">
                                          {entry.code}
                                        </span>
                                      </div>
                                      <h4 className="text-sm font-bold text-slate-900 dark:text-white mt-1 leading-snug">
                                        {lang === 'tr'
                                          ? invItem.item_name_tr
                                          : invItem.item_name_en ||
                                            invItem.item_name_tr}
                                      </h4>
                                      <div className="flex items-center flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-light text-slate-600 dark:text-slate-300 mt-0.5">
                                        <span className="font-mono font-bold">
                                          {invItem.legacy_code || 'SKU'}
                                        </span>
                                        <span>
                                          {d.stockOnHand}:{' '}
                                          <strong className="font-bold text-slate-900 dark:text-white">
                                            {qty}
                                          </strong>{' '}
                                          {invItem.unit_of_measure}
                                        </span>
                                        {entry.inventoryAsset && (
                                          <span className="font-mono text-purple-700 dark:text-purple-300 font-bold">
                                            S/N:{' '}
                                            {entry.inventoryAsset.serial_number}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </div>

                                {/* Primary Action: View Item (+ Quick Inbound/Outbound) */}
                                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-emerald-500/20">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      stopCamera();
                                      stopDesktopPhoneBridge();
                                      if (onViewExistingItem) {
                                        onViewExistingItem(invItem);
                                      } else {
                                        onClose();
                                      }
                                    }}
                                    className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer"
                                  >
                                    {d.btnViewItem}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      stopCamera();
                                      stopDesktopPhoneBridge();
                                      onClose();
                                      onQuickAction?.(
                                        invItem,
                                        'INBOUND',
                                        entry.inventoryAsset
                                      );
                                    }}
                                    className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-slate-800 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 text-xs font-bold transition-colors cursor-pointer"
                                  >
                                    {d.btnInbound}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      stopCamera();
                                      stopDesktopPhoneBridge();
                                      onClose();
                                      onQuickAction?.(
                                        invItem,
                                        'OUTBOUND',
                                        entry.inventoryAsset
                                      );
                                    }}
                                    className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-slate-800 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-xs font-bold transition-colors cursor-pointer"
                                  >
                                    {d.btnOutbound}
                                  </button>
                                </div>
                              </div>
                            );
                          }

                          // -------------------------------------------------------
                          // CARD TYPE 2 & 3: NEW BARCODE (PUBLIC_MATCH / UNLISTED / CHECKING)
                          // -------------------------------------------------------
                          const isSelected =
                            effectiveSelectedNewBarcode === entry.code;
                          const isPublicMatch = entry.status === 'PUBLIC_MATCH';
                          const isChecking = entry.status === 'CHECKING';

                          const cardStyle = isPublicMatch
                            ? isSelected
                              ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/35 ring-1 ring-blue-500/40'
                              : 'border-blue-300/70 dark:border-blue-800/70 bg-blue-50/30 dark:bg-blue-950/20 hover:border-blue-400'
                            : isSelected
                            ? 'border-amber-500 bg-amber-50/60 dark:bg-amber-950/30 ring-1 ring-amber-500/30'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 hover:border-amber-400';

                          return (
                            <div
                              key={entry.code}
                              onClick={() => setSelectedNewBarcode(entry.code)}
                              role="radio"
                              aria-checked={isSelected}
                              tabIndex={0}
                              onKeyDown={(ev) => {
                                if (ev.key === 'Enter' || ev.key === ' ') {
                                  ev.preventDefault();
                                  setSelectedNewBarcode(entry.code);
                                }
                              }}
                              className={`rounded-xl border-2 p-3 transition-all cursor-pointer ${cardStyle}`}
                            >
                              <div className="flex items-start gap-3">
                                {/* Single-Barcode Radio Selection Ring */}
                                <div className="pt-0.5 shrink-0">
                                  <div
                                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
                                      isSelected
                                        ? isPublicMatch
                                          ? 'border-blue-600 bg-blue-600'
                                          : 'border-amber-600 bg-amber-600'
                                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                                    }`}
                                  >
                                    {isSelected && (
                                      <span className="w-2 h-2 rounded-full bg-white" />
                                    )}
                                  </div>
                                </div>

                                <div className="flex-1 min-w-0 space-y-1">
                                  <div className="flex items-center flex-wrap gap-1.5">
                                    {isChecking ? (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 animate-pulse">
                                        {d.badgeChecking}
                                      </span>
                                    ) : isPublicMatch ? (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-600 text-white">
                                        ✨ {d.badgePublicMatch}
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                                        {d.badgeUnlisted}
                                      </span>
                                    )}

                                    <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-white/80 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                      {formatBarcodeTypeLabel(entry.format)}
                                    </span>

                                    {entry.classification === 'IKEA_ARTICLE' && (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-900 dark:bg-sky-950/70 dark:text-sky-300 border border-sky-300 dark:border-sky-800">
                                        {d.ikeaBadgeArticle}
                                      </span>
                                    )}

                                    {entry.classification === 'IKEA_CARTON' && (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-900 dark:bg-sky-950/70 dark:text-sky-300 border border-sky-300 dark:border-sky-800">
                                        {d.ikeaBadgeCarton}
                                      </span>
                                    )}

                                    {entry.isTurkishGs1 && (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                                        TR • {d.gs1TurkeyBadge}
                                      </span>
                                    )}

                                    {entry.classification === 'GTIN_14' && (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                                        {d.classificationBadgeGtin14}
                                      </span>
                                    )}

                                    {isSelected && newBarcodeEntries.length > 1 && (
                                      <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400">
                                        • {d.selectedForNewItem}
                                      </span>
                                    )}
                                  </div>

                                  <div className="text-xs font-mono font-bold text-slate-900 dark:text-white break-all">
                                    {entry.code}
                                  </div>

                                  {entry.ikeaMetadata && (
                                    <div className="mt-1.5 rounded-lg border border-sky-200 dark:border-sky-800/70 bg-sky-50/70 dark:bg-sky-950/30 p-2 flex items-center gap-2.5">
                                      {entry.ikeaMetadata.imageUrl && (
                                        <img
                                          src={entry.ikeaMetadata.imageUrl}
                                          alt={entry.ikeaMetadata.seriesName || entry.ikeaMetadata.articleNumber}
                                          className="w-10 h-10 rounded-md object-cover bg-white border border-sky-200 dark:border-sky-800 shrink-0"
                                        />
                                      )}
                                      <div className="min-w-0 flex-1 text-[11px] space-y-0.5">
                                        <div className="font-bold text-sky-950 dark:text-sky-100 truncate">
                                          {entry.ikeaMetadata.seriesName
                                            ? `IKEA ${entry.ikeaMetadata.seriesName}${entry.ikeaMetadata.typeName ? ` • ${entry.ikeaMetadata.typeName}` : ''}`
                                            : `${d.ikeaPreviewSeries}: ${entry.ikeaMetadata.articleNumber}`}
                                        </div>
                                        <div className="text-[10px] font-light text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-2">
                                          <span className="font-mono font-bold">
                                            {entry.ikeaMetadata.articleNumber}
                                          </span>
                                          {entry.ikeaMetadata.measurements && (
                                            <span>{entry.ikeaMetadata.measurements}</span>
                                          )}
                                          {entry.ikeaMetadata.supplierId && (
                                            <span>
                                              {d.ikeaPreviewSupplier}: #{entry.ikeaMetadata.supplierId}
                                            </span>
                                          )}
                                          {entry.ikeaMetadata.productionWeek && (
                                            <span>
                                              {d.ikeaPreviewWeek}: {entry.ikeaMetadata.productionWeek}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  )}

                                  {isPublicMatch && entry.publicSuggestion && (
                                    <div className="text-xs space-y-0.5">
                                      {entry.publicSuggestion.name && (
                                        <p className="font-bold text-blue-900 dark:text-blue-200">
                                          {entry.publicSuggestion.name}
                                        </p>
                                      )}
                                      {(entry.publicSuggestion.brand ||
                                        entry.publicSuggestion.source) && (
                                        <p className="text-[11px] font-light text-slate-600 dark:text-slate-400">
                                          {entry.publicSuggestion.brand
                                            ? `${entry.publicSuggestion.brand}`
                                            : ''}
                                          {entry.publicSuggestion.brand &&
                                          entry.publicSuggestion.source
                                            ? ' • '
                                            : ''}
                                          {entry.publicSuggestion.source || ''}
                                        </p>
                                      )}
                                    </div>
                                  )}

                                  {!isChecking && !isPublicMatch && (
                                    <p className="text-[11px] font-light text-slate-600 dark:text-slate-400">
                                      {entry.skippedExternalReason ===
                                      'URL_OR_NON_GTIN'
                                        ? d.urlSkippedText
                                        : d.unlistedConfirmText}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Minimal Staging Tray Actions: "+ Add New Item (Pre-Filled)" + "Link to Existing Catalog Item" */}
                    {selectedNewEntry && (
                      <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="text-[11px] font-light text-slate-500 dark:text-slate-400 truncate">
                            {lang === 'tr' ? 'Atanacak ID:' : 'Assigned ID:'}{' '}
                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                              {selectedNewEntry.code}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {canModifyDepotCatalog && (
                              <button
                                type="button"
                                disabled={selectedNewEntry.status === 'CHECKING'}
                                onClick={() => {
                                  setLinkError(null);
                                  setLinkPickerOpen((prev) => !prev);
                                }}
                                className={`min-h-[44px] h-11 sm:h-10 px-4 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
                                  linkPickerOpen
                                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white border-slate-400 dark:border-slate-600'
                                    : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-300 dark:border-slate-700'
                                }`}
                              >
                                {d.btnLinkToExisting}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={selectedNewEntry.status === 'CHECKING'}
                              onClick={() =>
                                handleProceedToAddNewItem(selectedNewEntry)
                              }
                              className="min-h-[44px] h-11 sm:h-10 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer shrink-0"
                            >
                              + {d.btnAddNewItemPrefilled}
                            </button>
                          </div>
                        </div>

                        {linkPickerOpen && canModifyDepotCatalog && (
                          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/90 p-3 space-y-2">
                            <input
                              type="text"
                              value={linkSearchQuery}
                              onChange={(e) =>
                                setLinkSearchQuery(e.target.value)
                              }
                              placeholder={d.linkSearchPlaceholder}
                              className={CONTROL_CLASS}
                            />
                            {linkError && (
                              <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                                {linkError}
                              </div>
                            )}
                            <div className="max-h-44 overflow-y-auto space-y-1.5">
                              {linkableCatalogResults.length === 0 ? (
                                <p className="text-[11px] font-light text-slate-500 dark:text-slate-400 py-2 text-center">
                                  {d.linkNoMatches}
                                </p>
                              ) : (
                                linkableCatalogResults.map((cat) => (
                                  <div
                                    key={cat.item_id}
                                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800"
                                  >
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                        {lang === 'tr'
                                          ? cat.item_name_tr
                                          : cat.item_name_en ||
                                            cat.item_name_tr}
                                      </div>
                                      <div className="text-[10px] font-light text-slate-500 dark:text-slate-400 truncate">
                                        {cat.legacy_code} • {cat.category}
                                        {cat.barcode_ean
                                          ? ` • ${cat.barcode_ean}`
                                          : ''}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      disabled={linkingBarcode}
                                      onClick={() =>
                                        void handleLinkBarcodeToItem(
                                          cat,
                                          selectedNewEntry.code
                                        )
                                      }
                                      className="h-8 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-[11px] font-bold shrink-0 cursor-pointer transition-colors"
                                    >
                                      {linkingBarcode
                                        ? d.linkingBarcode
                                        : d.linkConfirmBtn}
                                    </button>
                                  </div>
                                ))
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================= */}
          {/* MANUAL / NEW ITEM REGISTRATION FORM               */}
          {/* ================================================= */}
          {isRegistering && !isRemoteCompanionMode && (
            <form
              onSubmit={handleRegisterSubmit}
              className="bg-slate-50 dark:bg-slate-900/90 border border-blue-500/40 rounded-2xl p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
                <div>
                  <div className="flex items-center flex-wrap gap-2">
                    <h4 className="text-sm font-bold text-blue-600 dark:text-blue-400 uppercase">
                      {d.formTitle}
                    </h4>
                    {externalLookingUp && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 animate-pulse">
                        {d.lookingUpExternal}
                      </span>
                    )}
                    {externalSuggestionSource && !externalLookingUp && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                        ✨ {d.publicRepoAutofilled} ({externalSuggestionSource})
                      </span>
                    )}
                    {isTurkishGs1Barcode(regBarcode) && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                        TR • {d.gs1TurkeyBadge}
                      </span>
                    )}
                  </div>
                  {regBarcode && (
                    <p className="text-[11px] font-mono font-light text-slate-400 mt-0.5 break-all">
                      ID / EAN: <span className="font-bold">{regBarcode}</span>
                    </p>
                  )}
                  {externalLookupMissed &&
                    !externalLookingUp &&
                    !externalSuggestionSource && (
                      <p className="text-[11px] font-light text-amber-700 dark:text-amber-300 mt-1">
                        {d.noPublicMatchHint}
                      </p>
                    )}
                </div>
                <button
                  type="button"
                  onClick={handleSwitchToScanLookup}
                  className="min-h-[36px] px-2 text-slate-400 hover:text-slate-600 text-xs font-bold cursor-pointer shrink-0 ml-2"
                >
                  ✕ {common.cancel}
                </button>
              </div>

              {regError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 rounded-xl text-xs font-bold text-rose-700 dark:text-rose-300">
                  {regError}
                </div>
              )}

              {/* GS1 Turkey (868/869) & Turkish Brand Quick-Fill Accelerator */}
              {isTurkishGs1Barcode(regBarcode) && (
                <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/25 p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-rose-600 text-white">
                        {d.gs1TurkeyBadge}
                      </span>
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        {d.turkishBrandQuickFill}
                      </span>
                    </div>
                    <span className="text-[11px] font-light text-slate-500 dark:text-slate-400">
                      {d.turkishBrandHint}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {TURKISH_BRAND_QUICK_DIRECTORY.map((chip) => {
                      const isSelected =
                        regBrandModel.trim().toUpperCase() === chip.value;
                      return (
                        <button
                          key={chip.value}
                          type="button"
                          onClick={() => {
                            setRegBrandModel(chip.value);
                            setRegProductDomain(chip.domain);
                            if (!regNameTr.trim()) {
                              setRegNameTr(`${chip.label} `);
                            }
                            if (!regNameEn.trim()) {
                              setRegNameEn(`${chip.label} `);
                            }
                          }}
                          className={`h-8 px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                              : chip.featured
                                ? 'bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-700 hover:bg-rose-100 dark:hover:bg-rose-950/60'
                                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500'
                          }`}
                        >
                          {chip.featured ? `★ ${chip.label}` : chip.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ========================================================= */}
              {/* MILESTONE v2.9.3: TOP-MOUNTED REFERENCE PHOTO HERO CARD   */}
              {/* ========================================================= */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-800/60 p-4 flex flex-col sm:flex-row items-center sm:items-start gap-4">
                <input
                  ref={regDevicePhotoInputRef}
                  type="file"
                  accept="image/webp,image/jpeg,image/png,image/*"
                  onChange={(e) => void handleSelectReferencePhoto(e, 'LOCAL')}
                  className="hidden"
                />

                <div
                  onClick={() => {
                    if (!regRefPhoto) {
                      setIsRefWebcamOpen(true);
                    }
                  }}
                  className="relative w-28 h-28 md:w-32 md:h-32 rounded-2xl shrink-0 border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden flex flex-col items-center justify-center text-center cursor-pointer hover:border-blue-400 transition-colors"
                >
                  {regRefPhoto ? (
                    <>
                      <img
                        src={regRefPhoto.previewUrl}
                        alt="Reference preview"
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute bottom-1.5 inset-x-1.5 px-1.5 py-0.5 rounded-md bg-slate-950/85 text-emerald-400 text-[9px] font-mono font-bold truncate">
                        {formatBytesLabel(regRefPhoto.sizeBytes)} •{' '}
                        {regRefPhoto.formatLabel}
                      </span>
                    </>
                  ) : (
                    <>
                      <svg
                        className="w-8 h-8 text-slate-400 dark:text-slate-500 mb-1"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="1.6"
                          d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                        />
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="1.6"
                          d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"
                        />
                      </svg>
                      <span className="text-[10px] font-bold text-slate-400 dark:text-slate-500 px-2">
                        {tm.noPhotoPlaceholder}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex-1 min-w-0 flex flex-col justify-between space-y-3 text-center sm:text-left w-full">
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 block">
                      {d.lblRefPhoto}
                    </span>
                    <p className="text-[11px] font-light text-slate-500 dark:text-slate-400 mt-0.5">
                      {tm.dropzoneSub}
                    </p>
                    {regRefPhoto && (
                      <p className="text-[11px] font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-1 truncate">
                        ✓ {regRefPhoto.file.name} ({regRefPhoto.width}×
                        {regRefPhoto.height})
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                    <button
                      type="button"
                      disabled={regPhotoCompressing}
                      onClick={() => {
                        setRegPhotoSource('CAMERA');
                        setIsRefWebcamOpen(true);
                      }}
                      className="min-h-[44px] h-11 sm:h-10 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center space-x-1.5 shadow-2xs transition-colors cursor-pointer"
                    >
                      <span>
                        📷 {regRefPhoto ? tc.retakePhoto : tc.takePhoto}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={regPhotoCompressing}
                      onClick={() => regDevicePhotoInputRef.current?.click()}
                      className="min-h-[44px] h-11 sm:h-10 px-4 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold flex items-center space-x-1.5 transition-colors cursor-pointer"
                    >
                      <span>
                        📁{' '}
                        {regPhotoCompressing
                          ? tm.compressing
                          : tc.uploadImage}
                      </span>
                    </button>

                    {regRefPhoto && (
                      <button
                        type="button"
                        onClick={() => {
                          if (regRefPhoto.previewUrl) {
                            URL.revokeObjectURL(regRefPhoto.previewUrl);
                          }
                          setRegRefPhoto(null);
                        }}
                        className="min-h-[44px] h-11 sm:h-10 px-3.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 hover:bg-rose-200 text-rose-700 dark:text-rose-300 text-xs font-bold transition-colors cursor-pointer"
                      >
                        {d.btnRemovePhoto}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Primary Classification Filters (Required) */}
              <div className="space-y-3 text-xs bg-white/70 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      {d.lblProject}
                    </label>
                    <select
                      value={regProjectId}
                      onChange={(e) => setRegProjectId(e.target.value)}
                      className={`${CONTROL_CLASS} cursor-pointer`}
                    >
                      {projectOptions.map((p) => (
                        <option key={p.project_id} value={p.project_id}>
                          {p.project_name} ({p.project_id})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      {d.lblDepotDomain}
                    </label>
                    <select
                      value={regProductDomain}
                      onChange={(e) => setRegProductDomain(e.target.value)}
                      className={`${CONTROL_CLASS} cursor-pointer`}
                    >
                      <option value="CONSTRUCTION_MATERIALS">
                        {d.domainConstruction}
                      </option>
                      <option value="FURNISHING_AND_EQUIPMENT">
                        {d.domainFurnishing}
                      </option>
                    </select>
                  </div>
                </div>

                <CategoryCombobox
                  category={regCategory}
                  subcategory={regSubcategory}
                  onCategoryChange={setRegCategory}
                  onSubcategoryChange={setRegSubcategory}
                  catalogItems={catalogItems}
                  availableCategories={dynamicCategories}
                  currentRole={currentRole}
                  lang={lang}
                  onCategoriesMutated={onCatalogRefresh}
                  categoryLabel={d.lblCategory}
                  subcategoryLabel={d.lblSubcategory}
                  subcategoryPlaceholder={d.placeholderSubcategory}
                />
              </div>

              {/* Core & Extended Fields Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[10px] font-bold uppercase text-slate-500">
                      {d.lblBarcode}
                    </label>
                    {isEligibleForExternalLookup(regBarcode) && (
                      <button
                        type="button"
                        onClick={() =>
                          void triggerManualExternalLookup(regBarcode.trim())
                        }
                        className="text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {lang === 'tr' ? 'Rehberden Doldur' : 'Auto-Fill'}
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={regBarcode}
                    onChange={(e) => setRegBarcode(e.target.value)}
                    placeholder={
                      lang === 'tr'
                        ? 'Boş bırakılırsa otomatik üretilir'
                        : 'Auto-generated if left blank'
                    }
                    className={`${CONTROL_CLASS} font-mono`}
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblLegacyCode}
                  </label>
                  <input
                    type="text"
                    value={regLegacyCode}
                    onChange={(e) => setRegLegacyCode(e.target.value)}
                    placeholder="MAT-XXXX / WH-XXXX"
                    className={`${CONTROL_CLASS} font-mono`}
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblNameTr}
                  </label>
                  <input
                    type="text"
                    required
                    value={regNameTr}
                    onChange={(e) => setRegNameTr(e.target.value)}
                    placeholder="Örn: 24kW Inverter VRF Klima Dış Ünite"
                    className={CONTROL_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblNameEn}
                  </label>
                  <input
                    type="text"
                    value={regNameEn}
                    onChange={(e) => setRegNameEn(e.target.value)}
                    placeholder="e.g. 24kW Inverter VRF Outdoor Unit"
                    className={CONTROL_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblUnit}
                  </label>
                  <select
                    value={regUnit}
                    onChange={(e) => setRegUnit(e.target.value)}
                    className={`${CONTROL_CLASS} cursor-pointer`}
                  >
                    {d.units.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-[10px] font-bold uppercase text-slate-500">
                      {d.lblBrandModel}
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={regIsIkea}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setRegIsIkea(checked);
                          if (checked) {
                            setRegBrandModel('IKEA');
                            if (!regSupplier.trim()) {
                              setRegSupplier('IKEA');
                            }
                            if (
                              !regProductDomain ||
                              regProductDomain === 'CONSTRUCTION_MATERIALS'
                            ) {
                              setRegProductDomain('FURNISHING_AND_EQUIPMENT');
                            }
                            if (
                              !regLegacyCode.trim() ||
                              (autoGeneratedIkeaSku &&
                                regLegacyCode.trim() === autoGeneratedIkeaSku)
                            ) {
                              const nextSku = computeNextIkeaSku(catalogItems);
                              setRegLegacyCode(nextSku);
                              setAutoGeneratedIkeaSku(nextSku);
                            }
                          } else {
                            if (
                              autoGeneratedIkeaSku &&
                              regLegacyCode.trim() === autoGeneratedIkeaSku
                            ) {
                              setRegLegacyCode('');
                            }
                            setAutoGeneratedIkeaSku(null);
                            if (regBrandModel.trim().toUpperCase() === 'IKEA') {
                              setRegBrandModel('');
                            }
                          }
                        }}
                        className="rounded border-slate-300 dark:border-slate-700 text-[#0058A3] focus:ring-[#0058A3] cursor-pointer"
                      />
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider bg-[#0058A3] text-[#FFDB00] border border-[#004682]">
                        IKEA
                      </span>
                    </label>
                  </div>
                  <input
                    type="text"
                    value={regBrandModel}
                    onChange={(e) => setRegBrandModel(e.target.value)}
                    placeholder="Daikin / Grohe / Vitra"
                    className={CONTROL_CLASS}
                  />
                  {regIsIkea && (
                    <span className="mt-1 block text-[10px] font-light text-blue-600 dark:text-blue-400">
                      {d.ikeaAutoSkuHint}
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblSupplier}
                  </label>
                  <input
                    type="text"
                    value={regSupplier}
                    onChange={(e) => setRegSupplier(e.target.value)}
                    placeholder={
                      lang === 'tr'
                        ? 'Örn: Daikin Kıbrıs / Çimko'
                        : 'e.g. Daikin Cyprus / Lafarge'
                    }
                    className={CONTROL_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblCost}
                  </label>
                  <div className="flex space-x-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={regBaseCostEur}
                      onChange={(e) =>
                        setRegBaseCostEur(Number(e.target.value))
                      }
                      className="flex-1 min-h-[44px] h-11 sm:h-10 px-3.5 py-2 rounded-xl text-xs font-light border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                    />
                    <select
                      value={regSourceCurrency}
                      onChange={(e) => setRegSourceCurrency(e.target.value)}
                      className="w-24 min-h-[44px] h-11 sm:h-10 px-3.5 py-2 rounded-xl text-xs font-light border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 cursor-pointer"
                    >
                      <option value="GBP">GBP (£)</option>
                      <option value="EUR">EUR (€)</option>
                      <option value="TRY">TRY (₺)</option>
                      <option value="USD">USD ($)</option>
                    </select>
                  </div>
                  {Number(regBaseCostEur) > 0 && regSourceCurrency !== 'GBP' && (
                    <span className="mt-1 block text-[10px] font-light text-slate-400">
                      ≈{' '}
                      {formatCurrencyAmount(
                        convertCurrencyToGbp(
                          Number(regBaseCostEur) || 0,
                          regSourceCurrency,
                          rates
                        ),
                        'GBP'
                      )}{' '}
                      ({lang === 'tr' ? 'Baz Kur' : 'GBP Base'})
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblMarkup}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={regMarkupPct}
                    onChange={(e) => setRegMarkupPct(Number(e.target.value))}
                    className={CONTROL_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblPackaging}
                  </label>
                  <select
                    value={regPackagingType}
                    onChange={(e) =>
                      setRegPackagingType(e.target.value as PackagingUnitType)
                    }
                    className={`${CONTROL_CLASS} cursor-pointer`}
                  >
                    <option value="SINGLE_ITEM">{d.singleItem}</option>
                    <option value="ATOMIC_SET">{d.atomicSet}</option>
                  </select>
                </div>

                {regPackagingType === 'ATOMIC_SET' ? (
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      {d.lblPieces}
                    </label>
                    <input
                      type="number"
                      min="2"
                      value={regPieceCount}
                      onChange={(e) =>
                        setRegPieceCount(Number(e.target.value))
                      }
                      className={CONTROL_CLASS}
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      {d.lblProductUrl}
                    </label>
                    <input
                      type="url"
                      value={regProductUrl}
                      onChange={(e) => setRegProductUrl(e.target.value)}
                      placeholder="https://..."
                      className={CONTROL_CLASS}
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblInitialQty}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={regInitialQty}
                    onChange={(e) => setRegInitialQty(Number(e.target.value))}
                    className={CONTROL_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblIrsaliye}
                  </label>
                  <input
                    type="text"
                    value={regIrsaliye}
                    onChange={(e) => setRegIrsaliye(e.target.value)}
                    placeholder="IRS-2026-..."
                    className={`${CONTROL_CLASS} font-mono`}
                  />
                </div>

                <div className="sm:col-span-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="block text-[10px] font-bold uppercase text-slate-600 dark:text-slate-300">
                        {d.lblOpeningReceipt}
                      </span>
                      <span className="block text-[11px] font-light text-slate-500 dark:text-slate-400">
                        {d.openingReceiptHint}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={regReceiptInputRef}
                        type="file"
                        accept="image/*,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          setRegReceiptFile(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => regReceiptInputRef.current?.click()}
                        className="h-9 px-3 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-400 transition-colors cursor-pointer"
                      >
                        {regReceiptFile
                          ? d.btnChangeOpeningReceipt
                          : d.btnUploadOpeningReceipt}
                      </button>
                      {regReceiptFile && (
                        <button
                          type="button"
                          onClick={() => setRegReceiptFile(null)}
                          className="h-9 px-2.5 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>
                  {regReceiptFile && (
                    <div className="flex items-center gap-2 text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                      <span className="truncate">{regReceiptFile.name}</span>
                    </div>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    {d.lblSpecification}
                  </label>
                  <input
                    type="text"
                    value={regSpec}
                    onChange={(e) => setRegSpec(e.target.value)}
                    placeholder={d.placeholderSpec}
                    className={CONTROL_CLASS}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1.5">
                    {d.lblAttributes}
                  </label>
                  <AttributesEditor
                    key={`reg-attrs-${regFormKey}`}
                    value={regAttributes}
                    onChange={setRegAttributes}
                    productDomain={regProductDomain}
                    lang={lang}
                  />
                </div>

                <div className="sm:col-span-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <label className="min-h-[36px] flex items-center space-x-2 cursor-pointer mb-2">
                    <input
                      type="checkbox"
                      checked={regIsTrackable}
                      onChange={(e) => setRegIsTrackable(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      {d.lblTrackable}
                    </span>
                  </label>

                  {regIsTrackable && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-2 sm:pl-6">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                          {d.lblSerial}
                        </label>
                        <input
                          type="text"
                          value={regSerialNo}
                          onChange={(e) => setRegSerialNo(e.target.value)}
                          placeholder="SN-XXXX-YYYY"
                          className={`${CONTROL_CLASS} font-mono`}
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                          {d.lblWarranty}
                        </label>
                        <input
                          type="date"
                          value={regWarrantyDate}
                          onChange={(e) => setRegWarrantyDate(e.target.value)}
                          className={`${CONTROL_CLASS} font-mono`}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={handleSwitchToScanLookup}
                  className="min-h-[44px] px-4 py-2 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                >
                  {common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={regSubmitting || !regNameTr.trim()}
                  className="min-h-[44px] px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs flex items-center space-x-1.5 cursor-pointer"
                >
                  <span>
                    {regSubmitting
                      ? lang === 'tr'
                        ? 'Kaydediliyor...'
                        : 'Saving...'
                      : d.btnSaveAndIntake}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Sticky Modal Footer with Safe-Area Bottom Padding */}
        <div className="px-4 sm:px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between gap-2 shrink-0">
          <div className="text-[10px] font-mono font-bold text-slate-400">
            {activeDepotId}
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              stopDesktopPhoneBridge();
              onClose();
            }}
            className="min-h-[40px] px-4 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
          >
            {common.close}
          </button>
        </div>
      </div>

      {/* Cross-Device getUserMedia Live Camera Viewfinder for Reference Photo */}
      <WebcamCaptureModal
        isOpen={isRefWebcamOpen}
        onClose={() => setIsRefWebcamOpen(false)}
        lang={lang}
        onCaptured={(capturedResult) => {
          if (regRefPhoto?.previewUrl) {
            URL.revokeObjectURL(regRefPhoto.previewUrl);
          }
          setRegPhotoSource('CAMERA');
          setRegError(null);
          setRegRefPhoto(capturedResult);
        }}
      />
    </div>
  );
}
