/** Small synthetic Moodle pages and AJAX payloads for tests. None of this was captured from Warwick. */

export const DASHBOARD_HTML = `<!DOCTYPE html><html><head><title>Dashboard | Moodle</title>
<script>M.cfg = {"wwwroot":"https:\\/\\/moodle.warwick.ac.uk","sesskey":"Fx81kQ2pLm","sessiontimeout":"28800"};</script></head>
<body id="page-my-index" class="limitedwidth path-my chrome dir-ltr lang-en pagelayout-mydashboard">
<div class="block_myoverview block" data-block="myoverview"><h5 class="card-title">Course overview</h5></div>
<a href="https://moodle.warwick.ac.uk/login/logout.php?sesskey=Fx81kQ2pLm">Log out</a></body></html>`;

/** Moodle's own login page (what /my/ shows when the session expired and SSO is not used). */
export const LOGIN_HTML = `<!DOCTYPE html><html><head><title>Log in to the site | Moodle</title>
<script>M.cfg = {"wwwroot":"https:\\/\\/moodle.warwick.ac.uk","sesskey":"Zz00notlogged"};</script></head>
<body id="page-login-index" class="format-site path-login notloggedin pagelayout-login">
<form class="login-form" action="https://moodle.warwick.ac.uk/login/index.php" method="post" id="login">
<input type="text" name="username" id="username"><input type="password" name="password" id="password"><button type="submit">Log in</button></form>
</body></html>`;

/** One section per page: the course page lists sections only. */
export const COURSE_ONE_SECTION_HTML = `<!DOCTYPE html><html><head><script>M.cfg = {"sesskey":"Fx81kQ2pLm"};</script></head>
<body id="page-course-view-topics" class="format-topics path-course pagelayout-course course-4103">
<div role="main"><ul class="topics">
<li id="section-0" class="section course-section main" data-for="section" data-number="0"><h3 class="sectionname">General</h3><ul data-for="cmlist"></ul></li>
<li id="section-1" class="section course-section main section-summary" data-for="section" data-number="1"><h3 class="sectionname"><a href="https://moodle.warwick.ac.uk/course/view.php?id=4103&amp;section=1">Week 1</a></h3></li>
<li id="section-2" class="section course-section main section-summary" data-for="section" data-number="2"><h3 class="sectionname"><a href="https://moodle.warwick.ac.uk/course/view.php?id=4103&amp;section=2">Week 2</a></h3></li>
</ul></div></body></html>`;

export function sectionPage(n: number): string {
  return `<!DOCTYPE html><html><body id="page-course-view-topics" class="format-topics path-course course-4103"><div role="main">
<li id="section-${n}" class="section course-section main" data-for="section" data-number="${n}"><h3 class="sectionname">Week ${n}</h3>
<ul data-for="cmlist"><li class="activity modtype_resource" data-for="cmitem" data-id="${400 + n}">
<div class="activityname"><a class="aalink" href="https://moodle.warwick.ac.uk/mod/resource/view.php?id=${400 + n}"><span class="instancename">Example Sheet ${n}<span class="accesshide"> File</span></span></a></div></li></ul></li>
</div></body></html>`;
}

export const COURSES_JSON = JSON.stringify([
  {
    error: false,
    data: {
      courses: [
        { id: 4101, fullname: 'MA270 Analysis 3 (2026/27)', shortname: 'MA270-26', viewurl: 'https://moodle.warwick.ac.uk/course/view.php?id=4101' },
        { id: 4102, fullname: 'MA268 Algebra 3 (2026/27)', shortname: 'MA268-26', viewurl: 'https://moodle.warwick.ac.uk/course/view.php?id=4102' },
      ],
      nextoffset: 2,
    },
  },
]);

export const EVENTS_JSON = JSON.stringify([
  {
    error: false,
    data: {
      events: [
        { id: 9501, name: 'Assignment 1 submission is due', timesort: 1792148400, modulename: 'assign', course: { id: 4101 }, url: 'https://moodle.warwick.ac.uk/mod/assign/view.php?id=205' },
        { id: 9502, name: 'Week 2 quiz closes', timesort: 1792234800, modulename: 'quiz', course: { id: 4101 }, url: 'https://moodle.warwick.ac.uk/mod/quiz/view.php?id=206' },
      ],
      firstid: 9501,
      lastid: 9502,
    },
  },
]);

export const AJAX_LOGIN_REQUIRED = JSON.stringify([{ error: true, exception: { message: 'Course or activity not accessible. (You are not logged in)', errorcode: 'requireloginerror' } }]);

/** A minimal valid-looking PDF body. */
export function pdfBytes(extra = ''): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n${extra}\n%%EOF\n`);
}
