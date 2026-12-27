/**
 * Extra Settings sections, one file per feature so agents never edit the same file.
 * Each section file default-exports a component that renders a <SettingsSection> (or null).
 */
import { STORE_EDITION } from '@core';
import TrackingSection from './TrackingSection';
import DesktopSection from './DesktopSection';
import LibrarySection from './LibrarySection';
import CalendarSection from './CalendarSection';
import TutorSection from './TutorSection';
import RevisitSection from './RevisitSection';
import DataSection from './DataSection';
import DiagnosticsSection from './DiagnosticsSection';
import ModulesSection from './ModulesSection';
import AppearanceSection from './AppearanceSection';
import TranscriptSection from './TranscriptSection';
import AnswerSection from './AnswerSection';
import WelcomeSection from './WelcomeSection';

// The store copy never fetches transcripts (core/src/edition.ts).
export const EXTRA_SECTIONS = [ModulesSection, AppearanceSection, TrackingSection, DesktopSection, LibrarySection, ...(STORE_EDITION ? [] : [TranscriptSection]), AnswerSection, CalendarSection, TutorSection, RevisitSection, DataSection, DiagnosticsSection, WelcomeSection];

export function ExtraSettings() {
  return (
    <>
      {EXTRA_SECTIONS.map((S, i) => (
        <S key={i} />
      ))}
    </>
  );
}
