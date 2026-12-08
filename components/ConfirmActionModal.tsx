'use client';

import React, { useEffect, useState } from 'react';

export type ConfirmActionVariant = 'danger' | 'warning' | 'primary';

export interface ConfirmActionModalProps {
  isOpen: boolean;
  variant?: ConfirmActionVariant;
  title: string;
  description: string;
  contextBadge?: string | null;
  confirmLabel: string;
  cancelLabel: string;
  loading?: boolean;
  requireReason?: boolean;
  minReasonLength?: number;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  reasonErrorText?: string;
  onConfirm: (reason?: string) => void | Promise<void>;
  onCancel: () => void;
}

const VARIANT_STYLES: Record<
  ConfirmActionVariant,
  {
    iconBg: string;
    iconColor: string;
    border: string;
    confirmBtn: string;
    badge: string;
  }
> = {
  danger: {
    iconBg:
      'bg-rose-100 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-800',
    iconColor: 'text-rose-600 dark:text-rose-400',
    border: 'border-rose-200 dark:border-rose-900/70',
    confirmBtn: 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs',
    badge:
      'bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800',
  },
  warning: {
    iconBg:
      'bg-amber-100 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-800',
    iconColor: 'text-amber-600 dark:text-amber-400',
    border: 'border-amber-200 dark:border-amber-900/70',
    confirmBtn: 'bg-amber-600 hover:bg-amber-700 text-white shadow-xs',
    badge:
      'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800',
  },
  primary: {
    iconBg:
      'bg-blue-100 dark:bg-blue-950/70 border border-blue-300 dark:border-blue-800',
    iconColor: 'text-blue-600 dark:text-blue-400',
    border: 'border-slate-200 dark:border-slate-800',
    confirmBtn: 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs',
    badge:
      'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800',
  },
};

function ConfirmActionModalBody({
  variant = 'primary',
  title,
  description,
  contextBadge,
  confirmLabel,
  cancelLabel,
  loading = false,
  requireReason = false,
  minReasonLength = 3,
  reasonLabel,
  reasonPlaceholder,
  reasonErrorText,
  onConfirm,
  onCancel,
}: Omit<ConfirmActionModalProps, 'isOpen'>) {
  const [reasonText, setReasonText] = useState<string>('');
  const [showReasonError, setShowReasonError] = useState<boolean>(false);

  const styles = VARIANT_STYLES[variant];
  const trimmedReason = reasonText.trim();
  const isReasonValid =
    !requireReason || trimmedReason.length >= minReasonLength;

  const handleConfirmClick = () => {
    if (requireReason && !isReasonValid) {
      setShowReasonError(true);
      return;
    }
    void onConfirm(requireReason ? trimmedReason : undefined);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-action-modal-title"
      onClick={() => {
        if (!loading) onCancel();
      }}
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-fade-in font-sans select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-[calc(100vw-1.5rem)] max-w-md bg-white dark:bg-[#0f172a] rounded-2xl border ${styles.border} shadow-2xl overflow-hidden`}
      >
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${styles.iconBg} ${styles.iconColor}`}
            >
              {variant === 'danger' ? (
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
                    d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                  />
                </svg>
              ) : variant === 'warning' ? (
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
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
              ) : (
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
                    d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1.5">
              <h3
                id="confirm-action-modal-title"
                className="text-sm sm:text-base font-bold text-slate-900 dark:text-white uppercase tracking-tight leading-snug"
              >
                {title}
              </h3>
              <p className="text-xs font-light text-slate-600 dark:text-slate-300 leading-relaxed">
                {description}
              </p>
            </div>
          </div>

          {contextBadge && (
            <div
              className={`px-3 py-2 rounded-xl text-xs font-mono font-bold break-words ${styles.badge}`}
            >
              {contextBadge}
            </div>
          )}

          {requireReason && (
            <div className="space-y-1.5">
              {reasonLabel && (
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {reasonLabel} *
                </label>
              )}
              <textarea
                rows={2}
                value={reasonText}
                disabled={loading}
                onChange={(e) => {
                  setReasonText(e.target.value);
                  if (showReasonError) {
                    setShowReasonError(false);
                  }
                }}
                placeholder={reasonPlaceholder || ''}
                className="w-full px-3.5 py-2 rounded-xl text-xs font-light border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-rose-500 resize-none"
              />
              {showReasonError && !isReasonValid && reasonErrorText && (
                <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                  {reasonErrorText}
                </p>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col-reverse sm:flex-row justify-end gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={onCancel}
              className="w-full sm:w-auto h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={loading || (requireReason && !isReasonValid)}
              onClick={handleConfirmClick}
              className={`w-full sm:w-auto h-10 px-5 rounded-xl text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${styles.confirmBtn}`}
            >
              {loading && (
                <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
              )}
              <span>{confirmLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ConfirmActionModal(props: ConfirmActionModalProps) {
  const { isOpen, loading = false, onCancel } = props;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onCancel]);

  if (!isOpen) return null;

  return <ConfirmActionModalBody {...props} />;
}
