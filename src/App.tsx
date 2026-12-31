import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  LayoutDashboard,
  PlusCircle,
  IndianRupee,
  Wallet,
  ClockAlert,
  ReceiptText,
  BookUser,
  MoreHorizontal,
  X,
  Building2,
  FileSpreadsheet,
  FileUp,
  ChevronRight,
  HardDriveDownload,
  Scale,
  MessageCircle,
  Camera,
  LogOut,
} from 'lucide-react';
import type {
  CollectionRecord,
  LenderPortfolioState,
  ThreeWheelerLoan,
} from './types/finance.ts';
import { auth, signOutUser } from './lib/firebase.ts';
import {
  ensureUserOfficeProfile,
  subscribeToPortfolio,
} from './lib/cloudStore.ts';
import { formatINR, getOverdueDays } from './lib/financeMath.ts';
import { CloudSignInScreen } from './components/CloudSignInScreen.tsx';
import { PortfolioDashboardView } from './components/PortfolioDashboardView.tsx';
import type { LedgerSubTab } from './components/CollectionLedgerView.tsx';
import type { BulkImportMode } from './components/BulkImportView.tsx';
import { ManageFirmsModal } from './components/ManageFirmsModal.tsx';
import { BackupRestoreModal } from './components/BackupRestoreModal.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { OwnerEodSummaryModal } from './components/OwnerEodSummaryModal.tsx';
import { WeeklyBackupBanner } from './components/WeeklyBackupBanner.tsx';
import {
  BACKUP_UPDATED_EVENT,
  downloadPortfolioJsonBackup,
  readBackupReminderStatus,
  recordExcelBackupDownloaded,
  snoozeBackupReminder,
} from './lib/backupReminder.ts';

const CollectionReceiptModal = lazy(() =>
  import('./components/CollectionReceiptModal.tsx').then((m) => ({
    default: m.CollectionReceiptModal,
  })),
);

async function triggerFullExcelExport(
  portfolio: LenderPortfolioState,
  firm: string,
  uid?: string,
) {
  const { exportFullBusinessExcel } = await import('./lib/excelExport.ts');
  exportFullBusinessExcel(portfolio, firm);
  if (uid && firm === 'All') {
    recordExcelBackupDownloaded(uid);
  }
}

const NewLoanView = lazy(() =>
  import('./components/NewLoanView.tsx').then((m) => ({ default: m.NewLoanView })),
);
const CollectEmiView = lazy(() =>
  import('./components/CollectEmiView.tsx').then((m) => ({ default: m.CollectEmiView })),
);
const OverdueQueueView = lazy(() =>
  import('./components/OverdueQueueView.tsx').then((m) => ({ default: m.OverdueQueueView })),
);
const CollectionLedgerView = lazy(() =>
  import('./components/CollectionLedgerView.tsx').then((m) => ({ default: m.CollectionLedgerView })),
);
const CustomerPassbookView = lazy(() =>
  import('./components/CustomerPassbookView.tsx').then((m) => ({ default: m.CustomerPassbookView })),
);
const BulkImportView = lazy(() =>
  import('./components/BulkImportView.tsx').then((m) => ({ default: m.BulkImportView })),
);

const ViewLoadingFallback = () => (
  <div className="space-y-4 animate-pulse">
    <div className="h-28 rounded-xl border border-slate-200 bg-white" />
    <div className="h-64 rounded-xl border border-slate-200 bg-white" />
  </div>
);

type NavSection =
  | 'portfolio'
  | 'new-loan'
  | 'collect'
  | 'overdue'
  | 'ledger'
  | 'passbook'
  | 'import';

const NAV_ITEMS: {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'portfolio', label: 'Loan Portfolio', icon: LayoutDashboard },
  { id: 'new-loan', label: 'New 3W Loan', icon: PlusCircle },
  { id: 'collect', label: 'Collect EMI', icon: IndianRupee },
  { id: 'overdue', label: 'Overdue Queue', icon: ClockAlert },
  { id: 'ledger', label: 'Cash Sheet & Ledger', icon: ReceiptText },
  { id: 'passbook', label: 'Customer Passbook', icon: BookUser },
  { id: 'import', label: 'Scan & Bulk Import', icon: Camera },
];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const [portfolio, setPortfolio] = useState<LenderPortfolioState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeNav, setActiveNav] = useState<NavSection>('portfolio');
  const [ledgerInitialTab, setLedgerInitialTab] = useState<LedgerSubTab>('cash-sheet');
  const [importInitialMode, setImportInitialMode] = useState<BulkImportMode>('scan');
  const [selectedLoanId, setSelectedLoanId] = useState<string>('');
  const [newLoanPrefill, setNewLoanPrefill] = useState<ThreeWheelerLoan | null>(null);
  const [customerPayFlow, setCustomerPayFlow] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<CollectionRecord | null>(null);
  const [showManageFirms, setShowManageFirms] = useState(false);
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [eodSummaryFirm, setEodSummaryFirm] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [backupTick, setBackupTick] = useState(0);
  const [downloadingBothBackup, setDownloadingBothBackup] = useState(false);

  useEffect(() => {
    const onBackupUpdated = () => setBackupTick((t) => t + 1);
    window.addEventListener(BACKUP_UPDATED_EVENT, onBackupUpdated);
    return () => window.removeEventListener(BACKUP_UPDATED_EVENT, onBackupUpdated);
  }, []);

  const backupReminderStatus = useMemo(() => {
    if (!currentUser || !portfolio) return null;
    const recordCount =
      portfolio.loans.length +
      portfolio.collections.length +
      (portfolio.handLoans?.length ?? 0);
    return readBackupReminderStatus(currentUser.uid, recordCount, nowMs);
    // backupTick forces re-read from localStorage whenever a backup completes or is snoozed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser, portfolio, nowMs, backupTick]);

  const handleDownloadBothBackups = async () => {
    if (!currentUser || !portfolio || downloadingBothBackup) return;
    setDownloadingBothBackup(true);
    try {
      await triggerFullExcelExport(portfolio, 'All', currentUser.uid);
      downloadPortfolioJsonBackup(currentUser.uid, portfolio);
    } finally {
      setDownloadingBothBackup(false);
    }
  };

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (u) => {
      setCurrentUser(u);
      setAuthReady(true);
      if (!u) {
        setPortfolio(null);
        setLoading(false);
        setLoadError(null);
      }
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    if (!authReady || !currentUser) return;
    let unsub: (() => void) | null = null;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    (async () => {
      try {
        await ensureUserOfficeProfile(currentUser);
        if (cancelled) return;
        unsub = subscribeToPortfolio(
          currentUser,
          (data) => {
            setPortfolio(data);
            setLoadError(null);
            setLoading(false);
            setSelectedLoanId((prev) => {
              if (prev && data.loans.some((l) => l.id === prev)) return prev;
              return data.loans[0]?.id ?? '';
            });
          },
          (err) => {
            setLoadError(
              err.message || 'Unable to sync with cloud database. Please retry.',
            );
            setLoading(false);
          },
        );
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Unable to initialize your cloud finance book. Please retry.',
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [authReady, currentUser, retryTick]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const overdueCount = useMemo(() => {
    if (!portfolio) return 0;
    return portfolio.loans.filter(
      (l) => l.status === 'Overdue' || getOverdueDays(l, nowMs) > 0,
    ).length;
  }, [portfolio, nowMs]);

  const handleOpenCollect = (loanId?: string, asCustomer = false) => {
    if (loanId) setSelectedLoanId(loanId);
    setCustomerPayFlow(asCustomer);
    setActiveNav('collect');
    setMobileMenuOpen(false);
  };

  const handleOpenPassbook = (loanId: string) => {
    setSelectedLoanId(loanId);
    setActiveNav('passbook');
    setMobileMenuOpen(false);
  };

  const handleAddAnotherVehicle = (sourceLoan: ThreeWheelerLoan) => {
    setNewLoanPrefill(sourceLoan);
    setActiveNav('new-loan');
    setMobileMenuOpen(false);
  };

  const currentSectionLabel =
    NAV_ITEMS.find((i) => i.id === activeNav)?.label ?? 'Loan Portfolio';

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="font-display text-base font-bold text-slate-900">
            RAMESHWARI FINANCIERS
          </div>
          <p className="text-xs text-slate-500">Checking your cloud session...</p>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <CloudSignInScreen />;
  }

  const businessTitle = portfolio?.lender.businessName || 'RAMESHWARI FINANCIERS';

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white border-r border-slate-200">
      <div>
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5">
          <button
            type="button"
            onClick={() => {
              setActiveNav('portfolio');
              setMobileMenuOpen(false);
            }}
            className="font-display text-sm font-bold tracking-tight text-slate-900 truncate text-left"
          >
            {businessTitle}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav aria-label="Primary navigation" className="px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setCustomerPayFlow(false);
                  if (item.id === 'new-loan') setNewLoanPrefill(null);
                  if (item.id === 'ledger') setLedgerInitialTab('cash-sheet');
                  if (item.id === 'import') setImportInitialMode('scan');
                  setActiveNav(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'overdue' && overdueCount > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      isActive ? 'text-amber-300' : 'text-red-700 font-semibold'
                    }`}
                  >
                    {overdueCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Quick 3-Wheeler Borrower Passbooks */}
        {portfolio && portfolio.loans.length > 0 && (
          <div className="mt-2 border-t border-slate-200 px-4 pt-4">
            <div className="px-2 text-xs font-medium text-slate-500">
              Active 3-Wheeler Accounts
            </div>
            <div className="mt-2 space-y-1">
              {portfolio.loans.slice(0, 5).map((loan) => {
                const isSelected = activeNav === 'passbook' && selectedLoanId === loan.id;
                return (
                  <button
                    key={loan.id}
                    type="button"
                    onClick={() => handleOpenPassbook(loan.id)}
                    className={`w-full rounded-lg px-2.5 py-2 text-left transition-colors ${
                      isSelected
                        ? 'bg-slate-100 text-slate-900'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-slate-900">
                        {loan.borrower.fullName}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-600 shrink-0">
                        {formatINR(loan.remainingBalance)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-1 text-[11px] text-slate-500">
                      <span className="truncate">{loan.firmName}</span>
                      <span
                        className={`shrink-0 font-mono ${
                          loan.status === 'Overdue'
                            ? 'text-red-700 font-semibold'
                            : loan.status === 'Due Soon'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {loan.status}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Lender Office Footer */}
      {portfolio && (
        <div className="border-t border-slate-200 px-5 py-4 space-y-2.5">
          <PWAInstallButton variant="sidebar" />
          <button
            type="button"
            onClick={() => {
              setEodSummaryFirm('All');
              setMobileMenuOpen(false);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#16a34a] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#15803d] whitespace-nowrap"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            Owner EOD WhatsApp
          </button>
          <button
            type="button"
            onClick={() => {
              setLedgerInitialTab('tax-ca');
              setActiveNav('ledger');
              setMobileMenuOpen(false);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#0d6e5d]/30 bg-emerald-50/60 px-3 py-2 text-xs font-semibold text-[#0d6e5d] transition-colors hover:bg-emerald-50 whitespace-nowrap"
          >
            <Scale className="h-3.5 w-3.5" />
            CA / Tax Accountant Export
          </button>
          <button
            type="button"
            onClick={() => void triggerFullExcelExport(portfolio, 'All', currentUser.uid)}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#0d6e5d]" />
            Full Excel Report (.xlsx)
          </button>
          <button
            type="button"
            onClick={() => {
              setShowBackupModal(true);
              setMobileMenuOpen(false);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
          >
            <HardDriveDownload className="h-3.5 w-3.5 text-[#0d6e5d]" />
            Backup & Restore Data
          </button>
          <div className="pt-0.5">
            <div className="truncate text-xs font-semibold text-slate-900">
              {portfolio.lender.businessName}
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
              UPI: {portfolio.lender.upiHandle}
            </div>
            {currentUser.email && (
              <div className="mt-1 truncate text-[11px] text-slate-500">
                {currentUser.email}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => {
                setShowManageFirms(true);
                setMobileMenuOpen(false);
              }}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#0d6e5d] hover:underline whitespace-nowrap"
            >
              <Building2 className="h-3 w-3" />
              Office Profile &amp; 3 Firms
            </button>
            <button
              type="button"
              onClick={() => {
                void signOutUser();
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-red-700 whitespace-nowrap"
            >
              <LogOut className="h-3 w-3" />
              Sign Out
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F7F9] text-slate-900 lg:flex">
      <aside className="hidden lg:block lg:w-64 lg:shrink-0">
        <div className="sticky top-0 h-screen overflow-y-auto">{sidebarContent}</div>
      </aside>

      {/* Mobile Bottom Sheet ("More" App Drawer) */}
      {mobileMenuOpen && portfolio && (
        <div className="fixed inset-0 z-50 flex items-end lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 w-full max-h-[86vh] overflow-y-auto rounded-t-3xl bg-white px-5 pb-6 pt-3 pb-safe shadow-2xl">
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-200" />
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <img
                  src="/pwa-192x192.png"
                  alt="Rameshwari Financiers"
                  className="h-9 w-9 rounded-xl"
                />
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    {portfolio.lender.businessName}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    UPI: {portfolio.lender.upiHandle}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close menu"
                className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-2.5">
              <PWAInstallButton
                variant="sheetRow"
                onActionTriggered={() => setMobileMenuOpen(false)}
              />

              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-slate-50/50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    setEodSummaryFirm('All');
                    setMobileMenuOpen(false);
                  }}
                  className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-left text-sm font-semibold text-emerald-800 bg-emerald-50/70 hover:bg-emerald-50"
                >
                  <span className="flex items-center gap-3">
                    <MessageCircle className="h-5 w-5 text-[#16a34a]" />
                    <span>Owner EOD WhatsApp Summary</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-emerald-600" />
                </button>
                {[
                  { id: 'import' as NavSection, label: 'Scan Paper Register Page', icon: Camera, tab: undefined, importMode: 'scan' as BulkImportMode },
                  { id: 'import' as NavSection, label: 'Bulk Import Excel (400+)', icon: FileUp, tab: undefined, importMode: '3w' as BulkImportMode },
                  { id: 'ledger' as NavSection, label: 'Daily Cash Sheet & Ledger', icon: ReceiptText, tab: 'cash-sheet' as LedgerSubTab, importMode: undefined },
                  { id: 'ledger' as NavSection, label: 'Office Cashbook & Expenses', icon: Wallet, tab: 'cashbook' as LedgerSubTab, importMode: undefined },
                  { id: 'ledger' as NavSection, label: 'CA / Tax Accountant Export', icon: Scale, tab: 'tax-ca' as LedgerSubTab, importMode: undefined },
                  { id: 'new-loan' as NavSection, label: 'Disburse New 3W Loan', icon: PlusCircle, tab: undefined, importMode: undefined },
                  { id: 'passbook' as NavSection, label: 'Customer Passbook & Edit', icon: BookUser, tab: undefined, importMode: undefined },
                ].map((entry) => {
                  const Icon = entry.icon;
                  return (
                    <button
                      key={entry.label}
                      type="button"
                      onClick={() => {
                        setCustomerPayFlow(false);
                        if (entry.tab) setLedgerInitialTab(entry.tab);
                        if (entry.importMode) setImportInitialMode(entry.importMode);
                        setActiveNav(entry.id);
                        setMobileMenuOpen(false);
                      }}
                      className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-left text-sm font-medium text-slate-900 hover:bg-slate-100"
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="h-5 w-5 text-[#0d6e5d]" />
                        <span>{entry.label}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    void triggerFullExcelExport(portfolio, 'All', currentUser.uid);
                    setMobileMenuOpen(false);
                  }}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 active:scale-[0.98]"
                >
                  <FileSpreadsheet className="h-4 w-4 text-[#0d6e5d]" />
                  Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowBackupModal(true);
                    setMobileMenuOpen(false);
                  }}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 active:scale-[0.98]"
                >
                  <HardDriveDownload className="h-4 w-4 text-[#0d6e5d]" />
                  Backup / Restore
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowManageFirms(true);
                  setMobileMenuOpen(false);
                }}
                className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 active:scale-[0.98]"
              >
                <Building2 className="h-4 w-4 text-[#0d6e5d]" />
                Office Profile &amp; 3 Firms
              </button>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-slate-500">Signed in as</div>
                  <div className="truncate text-xs font-semibold text-slate-800">
                    {currentUser.email || currentUser.displayName || 'Google Account'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void signOutUser();
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 active:scale-[0.98]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 lg:h-16 pt-safe items-center justify-between gap-4 border-b border-slate-200/80 bg-white/95 px-4 sm:px-8 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setActiveNav('portfolio')}
              className="flex lg:hidden items-center shrink-0"
              aria-label="Go to Home Portfolio"
            >
              <img
                src="/pwa-192x192.png"
                alt="Rameshwari Financiers"
                className="h-8 w-8 rounded-lg"
              />
            </button>
            <span className="text-sm font-semibold text-slate-900 whitespace-nowrap shrink-0">
              {currentSectionLabel}
            </span>
          </div>

          <div className="flex items-center shrink-0">
            {activeNav !== 'collect' ? (
              <button
                type="button"
                onClick={() => handleOpenCollect(selectedLoanId, false)}
                className="min-h-[38px] rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs sm:text-sm font-medium text-white transition-colors hover:bg-[#0a574a] active:scale-[0.98] whitespace-nowrap shrink-0"
              >
                Collect EMI
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveNav('new-loan')}
                className="min-h-[38px] rounded-lg bg-slate-900 px-4 py-2 text-xs sm:text-sm font-medium text-white transition-colors hover:bg-slate-800 active:scale-[0.98] whitespace-nowrap shrink-0"
              >
                New 3W Loan
              </button>
            )}
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-[1220px] flex-1 px-3.5 pt-4 pb-24 sm:px-8 sm:py-8 lg:pb-8">
          {loading ? (
            <div className="space-y-6 animate-pulse">
              <div className="h-64 rounded-xl border border-slate-200 bg-white" />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="h-24 rounded-xl border border-slate-200 bg-white" />
                <div className="h-24 rounded-xl border border-slate-200 bg-white" />
                <div className="h-24 rounded-xl border border-slate-200 bg-white" />
                <div className="h-24 rounded-xl border border-slate-200 bg-white" />
              </div>
              <div className="h-80 rounded-xl border border-slate-200 bg-white" />
            </div>
          ) : loadError || !portfolio ? (
            <div className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center">
              <h1 className="text-lg font-bold text-slate-900">Unable to Load Portfolio</h1>
              <p className="mt-2 text-sm text-slate-600">{loadError}</p>
              <button
                type="button"
                onClick={() => setRetryTick((t) => t + 1)}
                className="mt-5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {activeNav === 'portfolio' && (
                <>
                  {backupReminderStatus?.shouldShow && (
                    <WeeklyBackupBanner
                      status={backupReminderStatus}
                      downloading={downloadingBothBackup}
                      onDownloadBoth={() => void handleDownloadBothBackups()}
                      onOpenBackupCenter={() => setShowBackupModal(true)}
                      onSnooze={() => snoozeBackupReminder(currentUser.uid)}
                    />
                  )}
                  <PortfolioDashboardView
                    uid={currentUser.uid}
                    loans={portfolio.loans}
                    collections={portfolio.collections}
                    firms={portfolio.lender.firms}
                    businessName={portfolio.lender.businessName}
                    branchCity={portfolio.lender.branchCity}
                    upiHandle={portfolio.lender.upiHandle}
                    nowMs={nowMs}
                    onDisburseNewLoan={() => {
                      setNewLoanPrefill(null);
                      setActiveNav('new-loan');
                    }}
                    onCollectEmiForLoan={(loanId) => handleOpenCollect(loanId, false)}
                    onOpenCustomerPassbook={handleOpenPassbook}
                    onSelectReceipt={(rec) => setActiveReceipt(rec)}
                    onOpenOverdueQueue={() => setActiveNav('overdue')}
                    onOpenManageFirms={() => setShowManageFirms(true)}
                    onExportExcel={(firm) =>
                      void triggerFullExcelExport(portfolio, firm, currentUser.uid)
                    }
                    onOpenBulkImport={() => {
                      setImportInitialMode('3w');
                      setActiveNav('import');
                    }}
                    onOpenRegisterScanner={() => {
                      setImportInitialMode('scan');
                      setActiveNav('import');
                    }}
                    onOpenEodSummary={(firm) => setEodSummaryFirm(firm)}
                  />
                </>
              )}

              <Suspense fallback={<ViewLoadingFallback />}>
                {activeNav === 'new-loan' && (
                  <NewLoanView
                    uid={currentUser.uid}
                    firms={portfolio.lender.firms}
                    existingLoans={portfolio.loans}
                    prefillFromLoan={newLoanPrefill}
                    onLoanDisbursed={(newLoanId) => {
                      setNewLoanPrefill(null);
                      handleOpenPassbook(newLoanId);
                    }}
                    onOpenManageFirms={() => setShowManageFirms(true)}
                    onCancel={() => {
                      setNewLoanPrefill(null);
                      setActiveNav('portfolio');
                    }}
                  />
                )}

                {activeNav === 'collect' && (
                  <CollectEmiView
                    uid={currentUser.uid}
                    loans={portfolio.loans}
                    initialLoanId={selectedLoanId}
                    businessName={portfolio.lender.businessName}
                    upiHandle={portfolio.lender.upiHandle}
                    isCustomerMode={customerPayFlow}
                    onPaymentRecorded={() => {}}
                    onDone={() => {
                      setActiveNav(customerPayFlow ? 'passbook' : 'portfolio');
                      setCustomerPayFlow(false);
                    }}
                  />
                )}

                {activeNav === 'overdue' && (
                  <OverdueQueueView
                    loans={portfolio.loans}
                    firms={portfolio.lender.firms}
                    businessName={portfolio.lender.businessName}
                    upiHandle={portfolio.lender.upiHandle}
                    nowMs={nowMs}
                    onCollectEmi={(loanId) => handleOpenCollect(loanId, false)}
                    onOpenPassbook={handleOpenPassbook}
                  />
                )}

                {activeNav === 'ledger' && (
                  <CollectionLedgerView
                    uid={currentUser.uid}
                    collections={portfolio.collections}
                    handLoans={portfolio.handLoans ?? []}
                    handLoanPayments={portfolio.handLoanPayments ?? []}
                    officeCashbook={portfolio.officeCashbook ?? []}
                    loans={portfolio.loans}
                    firms={portfolio.lender.firms}
                    businessName={portfolio.lender.businessName}
                    branchCity={portfolio.lender.branchCity}
                    registrationNo={portfolio.lender.registrationNo}
                    supportPhone={portfolio.lender.supportPhone}
                    upiHandle={portfolio.lender.upiHandle}
                    initialTab={ledgerInitialTab}
                    onSelectReceipt={(rec) => setActiveReceipt(rec)}
                    onOpenEodSummary={(firm) => setEodSummaryFirm(firm)}
                    onDataChanged={() => {}}
                  />
                )}

                {activeNav === 'passbook' && (
                  <CustomerPassbookView
                    uid={currentUser.uid}
                    loans={portfolio.loans}
                    firms={portfolio.lender.firms}
                    selectedLoanId={selectedLoanId}
                    collections={portfolio.collections}
                    businessName={portfolio.lender.businessName}
                    branchCity={portfolio.lender.branchCity}
                    registrationNo={portfolio.lender.registrationNo}
                    supportPhone={portfolio.lender.supportPhone}
                    upiHandle={portfolio.lender.upiHandle}
                    nowMs={nowMs}
                    onSelectLoan={(id) => setSelectedLoanId(id)}
                    onPayNow={(loanId) => handleOpenCollect(loanId, true)}
                    onSelectReceipt={(rec) => setActiveReceipt(rec)}
                    onAddAnotherVehicle={handleAddAnotherVehicle}
                    onLoanUpdated={() => {}}
                  />
                )}

                {activeNav === 'import' && (
                  <BulkImportView
                    uid={currentUser.uid}
                    portfolio={portfolio}
                    firms={portfolio.lender.firms}
                    branchCity={portfolio.lender.branchCity}
                    existingLoanCount={portfolio.loans.length}
                    initialMode={importInitialMode}
                    onDataChanged={() => {}}
                    onImportComplete={() => {
                      setActiveNav('portfolio');
                    }}
                  />
                )}
              </Suspense>
            </>
          )}
        </main>

        <footer className="hidden lg:block border-t border-slate-200 bg-white px-4 py-4 sm:px-8">
          <div className="mx-auto flex max-w-[1220px] flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>{businessTitle} · 3-Wheeler Auto Finance (India)</span>
            <span>Simple Interest · Multi-Firm Ledger &amp; Cloud Sync</span>
          </div>
        </footer>
      </div>

      {/* Mobile Fixed Bottom Tab Bar (Thumb-Zone Navigation) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe lg:hidden"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          {(
            [
              { id: 'portfolio', label: 'Home', icon: LayoutDashboard },
              { id: 'collect', label: 'Collect', icon: IndianRupee },
              { id: 'ledger', label: 'Ledger', icon: ReceiptText },
              { id: 'overdue', label: 'Overdue', icon: ClockAlert },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeNav === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setCustomerPayFlow(false);
                  if (tab.id === 'ledger') setLedgerInitialTab('cash-sheet');
                  setActiveNav(tab.id);
                }}
                className={`relative flex flex-col items-center justify-center min-h-[48px] py-1.5 transition-colors ${
                  isActive ? 'text-[#0d6e5d]' : 'text-slate-500'
                }`}
              >
                <Icon className={`h-5 w-5 ${isActive ? 'stroke-[2.4]' : 'stroke-[1.9]'}`} />
                <span className="mt-1 text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
                  {tab.label}
                </span>
                {tab.id === 'overdue' && overdueCount > 0 && (
                  <span className="absolute top-1.5 right-3 font-mono text-[10px] font-bold tabular-nums text-red-600">
                    {overdueCount}
                  </span>
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`flex flex-col items-center justify-center min-h-[48px] py-1.5 transition-colors ${
              mobileMenuOpen ||
              activeNav === 'import' ||
              activeNav === 'new-loan' ||
              activeNav === 'passbook'
                ? 'text-[#0d6e5d]'
                : 'text-slate-500'
            }`}
          >
            <MoreHorizontal className="h-5 w-5" />
            <span className="mt-1 text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
              More
            </span>
          </button>
        </div>
      </nav>

      <OfflineIndicator />

      {activeReceipt && portfolio && (
        <Suspense fallback={null}>
          <CollectionReceiptModal
            record={activeReceipt}
            businessName={portfolio.lender.businessName}
            borrowerMobile={
              portfolio.loans.find((l) => l.id === activeReceipt.loanId)?.borrower.mobile
            }
            currentDueDate={activeReceipt.dueDate}
            nextDueDate={
              portfolio.loans.find((l) => l.id === activeReceipt.loanId)?.nextDueDate
            }
            onClose={() => setActiveReceipt(null)}
          />
        </Suspense>
      )}

      {showManageFirms && portfolio && (
        <ManageFirmsModal
          uid={currentUser.uid}
          portfolio={portfolio}
          onSaved={() => {}}
          onClose={() => setShowManageFirms(false)}
        />
      )}

      {showBackupModal && portfolio && (
        <BackupRestoreModal
          uid={currentUser.uid}
          portfolio={portfolio}
          onRestored={() => {}}
          onClose={() => setShowBackupModal(false)}
        />
      )}

      {eodSummaryFirm !== null && portfolio && (
        <OwnerEodSummaryModal
          portfolio={portfolio}
          nowMs={nowMs}
          initialFirm={eodSummaryFirm}
          onClose={() => setEodSummaryFirm(null)}
        />
      )}
    </div>
  );
}
