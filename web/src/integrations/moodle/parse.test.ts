import { describe, expect, it } from 'vitest';
import modern from './fixtures/course-modern.html?raw';
import legacy from './fixtures/course-legacy.html?raw';
import folder from './fixtures/folder.html?raw';
import { COURSE_ONE_SECTION_HTML, DASHBOARD_HTML, LOGIN_HTML } from './fixtures/pages';
import { describePageStructure, extractSesskey, isLoginPage, parseCoursePage, parseFolderPage } from './parse';

const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const BASE = 'https://moodle.warwick.ac.uk/course/view.php?id=4101';

describe('session and login detection', () => {
  it('reads the sesskey from M.cfg or a logout link', () => {
    expect(extractSesskey(DASHBOARD_HTML)).toBe('Fx81kQ2pLm');
    expect(extractSesskey('<a href="/login/logout.php?sesskey=Ab12Cd34">Log out</a>')).toBe('Ab12Cd34');
    expect(extractSesskey('<input type="hidden" name="sesskey" value="Qw12Er34Ty">')).toBe('Qw12Er34Ty');
    expect(extractSesskey('<p>nothing</p>')).toBeNull();
  });
  it('recognises login pages but not normal pages or an enrolment-key form', () => {
    expect(isLoginPage(doc(LOGIN_HTML))).toBe(true);
    expect(isLoginPage(doc('<p>x</p>'), 'https://moodle.warwick.ac.uk/login/index.php')).toBe(true);
    expect(isLoginPage(doc(DASHBOARD_HTML))).toBe(false);
    expect(isLoginPage(doc(modern))).toBe(false);
    expect(isLoginPage(doc('<body id="page-enrol-index"><form><input type="password" name="enrolpassword"></form></body>'))).toBe(false);
  });
});

describe('Moodle 4.x course page', () => {
  const c = parseCoursePage(doc(modern), { courseId: 4101, baseUrl: BASE });
  const byId = Object.fromEntries(c.activities.map((a) => [a.cmid, a]));

  it('finds activities with type, clean title, url and section', () => {
    expect(c.format).toBe('topics');
    expect(c.activities.map((a) => [a.cmid, a.modType])).toEqual([
      ['200', 'forum'],
      ['201', 'resource'],
      ['202', 'label'],
      ['203', 'resource'],
      ['204', 'resource'],
      ['209', 'resource'],
      ['205', 'assign'],
      ['206', 'quiz'],
      ['207', 'url'],
      ['208', 'folder'],
      ['210', 'folder'],
      ['212', 'resource'],
    ]);
    expect(byId['201']).toMatchObject({
      title: 'Lecture notes (chapter 1)',
      url: 'https://moodle.warwick.ac.uk/mod/resource/view.php?id=201',
      sectionName: 'Week 1',
      sectionNumber: 1,
      mimeHint: 'application/pdf',
    });
    expect(byId['203'].mimeHint).toBe('application/pdf');
    expect(byId['209'].mimeHint).toBe('application/vnd.ms-powerpoint');
    expect(byId['205'].sectionName).toBe('Week 2');
  });

  it('puts activities of a nested subsection in that subsection', () => {
    expect(byId['212']).toMatchObject({ sectionName: 'Extra material', sectionNumber: 7, title: 'Bonus notes on compactness' });
    expect(byId['211']).toBeUndefined();
  });

  it('reads activity completion from buttons, sr-only badge text and dropdowns', () => {
    expect(byId['201'].completion).toBe('complete'); // manual:undo
    expect(byId['205'].completion).toBe('incomplete'); // manual:mark-done
    expect(byId['203'].completion).toBe('incomplete'); // "To do: View"
    expect(byId['204'].completion).toBe('complete'); // "Done: View"
    expect(byId['206'].completion).toBe('incomplete'); // 4.3 dropdown "To do"
    expect(byId['207'].completion).toBeUndefined();
  });

  it('lists inline folder files with a revision-free path, label files and section-summary files', () => {
    expect(byId['208'].files).toBeUndefined(); // not inline: needs the folder page
    expect(byId['210'].files).toEqual([
      { path: 'Sheet1.pdf', name: 'Sheet1.pdf', url: 'https://moodle.warwick.ac.uk/pluginfile.php/88210/mod_folder/content/2/Sheet1.pdf?forcedownload=1', mimeHint: 'application/pdf' },
      { path: 'Sheet2.pdf', name: 'Sheet2.pdf', url: 'https://moodle.warwick.ac.uk/pluginfile.php/88210/mod_folder/content/2/Sheet2.pdf?forcedownload=1', mimeHint: 'application/pdf' },
    ]);
    expect(byId['202'].embedded).toEqual([
      { path: 'ps1.pdf', name: 'ps1.pdf', url: 'https://moodle.warwick.ac.uk/pluginfile.php/88202/mod_label/intro/ps1.pdf', mimeHint: 'application/pdf', text: 'Problem Sheet 1' },
    ]);
    expect(c.sectionFiles).toHaveLength(1);
    expect(c.sectionFiles[0]).toMatchObject({ sectionName: 'Exam preparation', sectionNumber: 4 });
    expect(c.sectionFiles[0].files.map((f) => [f.path, f.text])).toEqual([
      ['formula_sheet.pdf', 'Formula sheet'],
      ['past_paper_2025.pdf', 'here'],
    ]);
  });

  it('finds the EchoVideo block link and nothing else', () => {
    expect(c.echoLinks).toEqual(['https://echo360.org.uk/section/0f6c7b2e-1111-4a2b-9c3d-55aa66bb77cc/public']);
  });

  it('describes the page structure without content or secrets', () => {
    const s = describePageStructure(doc(modern));
    expect(s.bodyClasses).toEqual(expect.arrayContaining(['format-topics', 'pagelayout-course']));
    expect(s.counts['li.activity']).toBe(13);
    expect(s.modTypes.resource).toBe(5);
    expect(s.blockTitles).toContain('EchoVideo Lecture capture');
    const json = JSON.stringify(s);
    expect(json).not.toContain('Fx81kQ2pLm');
    expect(json).not.toContain('Announcements');
    expect(s.sampleActivity).toContain('modtype_forum');
  });
});

describe('Moodle 3.x course page', () => {
  const c = parseCoursePage(doc(legacy), { courseId: 4102, baseUrl: 'https://moodle.warwick.ac.uk/course/view.php?id=4102' });
  it('reads data-sectionname, module-N ids, completion icons and weeks format', () => {
    expect(c.format).toBe('weeks');
    expect(c.activities.map((a) => [a.cmid, a.modType, a.title, a.sectionName, a.sectionNumber, a.completion])).toEqual([
      ['300', 'url', 'EchoVideo recordings', 'General', 0, undefined],
      ['301', 'resource', 'Exercise Sheet 3', '5 October - 11 October', 1, 'complete'],
      ['302', 'resource', 'Groups handout (Word)', '5 October - 11 October', 1, 'incomplete'],
    ]);
    expect(c.activities[2].mimeHint).toBe('application/msword');
  });
  it('finds Echo360 via an LTI link in an echo block and an Echo-named URL activity', () => {
    expect(c.echoLinks.sort()).toEqual(['https://moodle.warwick.ac.uk/mod/lti/view.php?id=399', 'https://moodle.warwick.ac.uk/mod/url/view.php?id=300']);
  });
});

describe('one section per page and folder pages', () => {
  it('returns section page links when the course page lists no activities', () => {
    const c = parseCoursePage(doc(COURSE_ONE_SECTION_HTML), { courseId: 4103 });
    expect(c.activities).toEqual([]);
    expect(c.sectionPageLinks).toEqual([
      'https://moodle.warwick.ac.uk/course/view.php?id=4103&section=1',
      'https://moodle.warwick.ac.uk/course/view.php?id=4103&section=2',
    ]);
  });
  it('lists folder files including subfolders, deduped by path, skipping the download-folder button', () => {
    const files = parseFolderPage(doc(folder), 'https://moodle.warwick.ac.uk/mod/folder/view.php?id=208');
    expect(files.map((f) => f.path)).toEqual(['MA270_PS3.pdf', 'MA270_PS4.pdf', 'Older/MA270_PS3.pdf']);
    expect(files[0].mimeHint).toBe('application/pdf');
  });
});
