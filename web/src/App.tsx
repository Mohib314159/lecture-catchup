import { lazy, Suspense, useEffect, useRef, type ComponentType } from 'react';
import { useRoute, navigate, type Route } from './router';
import { dialogOpen, isTypingTarget } from './lib/keys';
import { useOverallProgress } from './lib/progress';
import { ui, useFullWidth } from './lib/ui';
import { scrollWhenReady, takeScrollRestore } from './state/viewState';
import { NAV, TITLES } from './components/shell/nav';
import { Sidebar } from './components/shell/Sidebar';
import { MobileTabBar } from './components/shell/MobileTabBar';
import { Header } from './components/shell/Header';
import { TopNav } from './components/shell/TopNav';
import { storedLook, useLook } from './components/shell/appearance';
import { SampleBanner } from './components/shell/SampleBanner';
import { ConnectionNotice } from './components/status/ConnectionNotice';
import { RestartNotice } from './components/status/RestartNotice';
import { ProgressBreakdown } from './components/shell/OverallProgress';
import { ShortcutsModal } from './components/shell/ShortcutsModal';
import { ToastHost } from './components/shell/ToastHost';
import { CommandPalette } from './components/palette/CommandPalette';
import TodayView from './views/today/TodayView';
import PlanView from './views/plan/PlanView';
import BacklogView from './views/backlog/BacklogView';
import InsightsView from './views/insights/InsightsView';
import SettingsView from './views/settings/SettingsView';
import LibraryView from './views/library/LibraryView';
import NotesView from './views/notes/NotesView';
import InboxView from './views/inbox/InboxView';
import SearchView from './views/search/SearchView';
import RevisitView from './views/revisit/RevisitView';
import SheetWorkspace from './views/workspace/SheetWorkspace';
import ExamView from './views/exam/ExamView';
import { STORE_EDITION } from '@core';
import TranscriptView from './views/transcript/TranscriptView';
import WelcomeView from './views/welcome/WelcomeView';
import { DamageNotice } from './views/damage/firstLook';
import { TourHost } from './components/tour/Tour';
import { AppEffects } from './state/effects';
import { QuickCapture } from './components/notes/QuickCapture';
import { SessionHost } from './components/session';
import { AssistantHost } from './components/assistant/AssistantPanel';

// Opened now and then, so it stays out of the first load.
const DamageView = lazy(() => import('./views/damage/DamageView'));
const CookedView = lazy(() => import('./views/cooked/CookedView'));
const RecapView = lazy(() => import('./views/recap/RecapView'));

const VIEWS: Record<Route, ComponentType> = {
  today: TodayView,
  plan: PlanView,
  backlog: BacklogView,
  insights: InsightsView,
  settings: SettingsView,
  library: LibraryView,
  notes: NotesView,
  inbox: InboxView,
  search: SearchView,
  sheet: SheetWorkspace,
  revisit: RevisitView,
  exam: ExamView,
  transcript: STORE_EDITION ? TodayView : TranscriptView, // the store copy has none
  welcome: WelcomeView,
  damage: DamageView,
  cooked: CookedView,
  recap: RecapView,
};

function useGlobalKeys() {
  const gPending = useRef<number | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // ⌘K / Ctrl+K works everywhere, even in inputs.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ui.togglePalette();
        return;
      }
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target) || dialogOpen()) return;

      const k = e.key;
      if (gPending.current !== null) {
        window.clearTimeout(gPending.current);
        gPending.current = null;
        // B is what opened Modules while it was called Backlog.
        const hit = NAV.find((n) => n.g.toLowerCase() === k.toLowerCase()) ?? (k.toLowerCase() === 'b' ? NAV.find((n) => n.route === 'backlog') : undefined);
        if (hit) {
          e.preventDefault();
          navigate(hit.route);
          return;
        }
      }
      if (k === 'g' || k === 'G') {
        gPending.current = window.setTimeout(() => (gPending.current = null), 1200);
        return;
      }
      if (k === '[' && storedLook() === 'classic') {
        e.preventDefault();
        ui.toggleSidebar();
        return;
      }
      if (k === '?') {
        e.preventDefault();
        ui.openShortcuts();
        return;
      }
      const num = NAV.find((n) => n.key === k);
      if (num && !e.shiftKey) {
        e.preventDefault();
        navigate(num.route);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export default function App() {
  const route = useRoute();
  const { progress, plan } = useOverallProgress();
  useGlobalKeys();

  useEffect(() => {
    document.title = `${TITLES[route] ?? 'Today'} · Catch-up`;
  }, [route]);

  // A new screen starts at the top; one you have gone back to is scrolled where you left it.
  useEffect(() => {
    const y = takeScrollRestore();
    if (y === null) window.scrollTo(0, 0);
    else return scrollWhenReady(y);
  }, [route]);

  const wide = useFullWidth(route);
  // The original look has the sidebar and header; the others one menu along the top (phones keep the header).
  const sidebar = useLook() === 'classic';
  const View = VIEWS[route];
  if (route === 'welcome') {
    // The first screens have the window to themselves.
    return (
      <>
        <WelcomeView />
        <ToastHost />
        <AppEffects />
      </>
    );
  }
  return (
    <div className="flex min-h-full">
      <a href="#main" className="lc-skip" onClick={(e) => (e.preventDefault(), document.getElementById('main')?.focus())}>
        Skip the menu
      </a>
      {sidebar && <Sidebar route={route} progress={progress} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {!sidebar && <TopNav route={route} />}
        <Header route={route} progress={progress} plan={plan} phoneOnly={!sidebar} />
        <SampleBanner />
        <ConnectionNotice route={route} />
        <DamageNotice route={route} />
        <RestartNotice />
        <main id="main" tabIndex={-1} className="lc-main min-w-0 flex-1 pb-16 md:pb-0" data-wide={wide} key={route}>
          <Suspense fallback={null}>
            <View />
          </Suspense>
        </main>
      </div>
      <AssistantHost />
      <MobileTabBar route={route} />
      <CommandPalette />
      <ProgressBreakdown progress={progress} plan={plan} />
      <ShortcutsModal />
      <QuickCapture />
      <SessionHost />
      <TourHost />
      <ToastHost />
      <AppEffects />
    </div>
  );
}
