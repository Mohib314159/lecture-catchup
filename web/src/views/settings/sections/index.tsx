/**
 * Extra Settings sections, one file per feature so agents never edit the same file.
 * Each section file default-exports a component that renders a <SettingsSection> (or null).
 */
import TrackingSection from './TrackingSection';
import DesktopSection from './DesktopSection';
import LibrarySection from './LibrarySection';
import CalendarSection from './CalendarSection';
import TutorSection from './TutorSection';
import DataSection from './DataSection';

export const EXTRA_SECTIONS = [TrackingSection, DesktopSection, LibrarySection, CalendarSection, TutorSection, DataSection];

export function ExtraSettings() {
  return (
    <>
      {EXTRA_SECTIONS.map((S, i) => (
        <S key={i} />
      ))}
    </>
  );
}
