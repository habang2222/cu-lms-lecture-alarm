(function () {
  "use strict";

  if (window !== window.top || window.__lectureNavigatorInstalled) {
    return;
  }
  window.__lectureNavigatorInstalled = true;

  const {
    cleanTitle,
    parseCompletionCount,
    parsePercent,
    isLectureIncomplete
  } = LectureAlarmLogic;

  function courseNameFromPage() {
    const candidates = [
      ".sub-content-title",
      ".course-title",
      "#left_course_name",
      ".lnb-title",
      "h2"
    ];
    for (const selector of candidates) {
      const value = cleanTitle(document.querySelector(selector)?.textContent || "");
      if (value && !/^온라인강의$/i.test(value)) {
        return value;
      }
    }
    const text = cleanTitle(document.body?.innerText || "");
    const match = text.match(/202\d-[12]학기\s+(.+?)(?:강의계획서|온라인강의)/);
    return cleanTitle(match?.[1] || "현재 과목");
  }

  function getCourses() {
    return Array.from(document.querySelectorAll("em.sub_open[kj]"))
      .map((element) => ({
        key: String(element.getAttribute("kj") || "").trim(),
        name: cleanTitle(element.textContent || element.getAttribute("title") || "")
      }))
      .filter((course) => course.key && course.name);
  }

  function openCourse(key) {
    const element = Array.from(document.querySelectorAll("em.sub_open[kj]"))
      .find((candidate) => candidate.getAttribute("kj") === key);
    if (!element) {
      throw new Error("과목을 찾을 수 없습니다.");
    }
    element.click();
    return { opening: true };
  }

  function weekNumber(tile) {
    return String(tile?.id || "").replace(/^week-/, "").trim();
  }

  function parseViewGo(value) {
    const match = String(value || "").match(
      /viewGo\(\s*['\"]([^'\"]*)['\"]\s*,\s*['\"]([^'\"]*)['\"]\s*,\s*['\"]([^'\"]*)['\"]\s*,\s*['\"]([^'\"]*)['\"]\s*,\s*['\"]([^'\"]*)['\"]\s*\)/
    );
    if (!match) {
      return null;
    }
    return {
      week: match[1],
      seq: match[2],
      deadline: match[3],
      serverNow: match[4],
      itemId: match[5]
    };
  }

  function waitForWeek(tile, beforeHtml) {
    if (tile.classList.contains("wb-choice")) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const form = document.querySelector("#lecture_form") || document.body;
      let settled = false;
      const finish = (error) => {
        if (settled) {
          return;
        }
        settled = true;
        observer.disconnect();
        clearTimeout(timer);
        error ? reject(error) : resolve();
      };
      const observer = new MutationObserver(() => {
        const current = document.querySelector("#lecture_form")?.innerHTML || "";
        if (tile.classList.contains("wb-choice") && current && current !== beforeHtml) {
          finish();
        }
      });
      observer.observe(form, { childList: true, subtree: true, attributes: true });
      const timer = setTimeout(() => {
        if (tile.classList.contains("wb-choice")) {
          finish();
        } else {
          finish(new Error(`${weekNumber(tile)}주차 정보를 불러오지 못했습니다.`));
        }
      }, 12_000);
      tile.click();
    });
  }

  async function selectWeek(week) {
    const tile = document.querySelector(`#week-${CSS.escape(String(week))}`);
    if (!tile) {
      throw new Error(`${week}주차를 찾을 수 없습니다.`);
    }
    const beforeHtml = document.querySelector("#lecture_form")?.innerHTML || "";
    await waitForWeek(tile, beforeHtml);
    return tile;
  }

  function parseVisibleLessons(course) {
    const results = [];
    const seen = new Set();
    const elements = document.querySelectorAll("#lecture_form [onclick*='viewGo(']");
    for (const element of elements) {
      const args = parseViewGo(element.getAttribute("onclick"));
      if (!args) {
        continue;
      }

      const row = element.closest("li") || element.parentElement;
      const progressElement = row?.querySelector?.("[id='per_text'], [class*='percent' i]");
      const progress = parsePercent(progressElement?.textContent || row?.textContent || "");
      if (!isLectureIncomplete(progress, args.deadline, args.serverNow)) {
        continue;
      }

      const id = `${course.key}|${args.week}|${args.seq}|${args.itemId}`;
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      results.push({
        id,
        courseKey: course.key,
        courseName: course.name || courseNameFromPage(),
        week: args.week,
        seq: args.seq,
        itemId: args.itemId,
        deadline: args.deadline,
        serverNow: args.serverNow,
        progress: Number.isFinite(progress) ? progress : 0,
        title: cleanTitle(element.textContent || `${args.week}주차 강의`)
      });
    }
    return results;
  }

  async function scanCourse(course) {
    const tiles = Array.from(document.querySelectorAll(".wb[id^='week-']"));
    const candidates = tiles.filter((tile) => {
      const count = parseCompletionCount(tile.querySelector(".wb-status")?.textContent || "");
      if (count) {
        return count.total > 0 && count.current < count.total;
      }
      return !/\bwb-off\b|\bdisabled\b/.test(tile.className);
    });

    const lessons = [];
    for (const tile of candidates) {
      const week = weekNumber(tile);
      if (!week) {
        continue;
      }
      await selectWeek(week);
      lessons.push(...parseVisibleLessons(course));
    }

    const unique = new Map(lessons.map((lesson) => [lesson.id, lesson]));
    return {
      courseName: course.name || courseNameFromPage(),
      lessons: Array.from(unique.values())
    };
  }

  async function openLesson(target) {
    await selectWeek(target.week);
    const candidates = Array.from(document.querySelectorAll("#lecture_form [onclick*='viewGo(']"));
    const element = candidates.find((candidate) => {
      const args = parseViewGo(candidate.getAttribute("onclick"));
      return args && args.seq === String(target.seq) && args.itemId === String(target.itemId);
    }) || candidates.find((candidate) => cleanTitle(candidate.textContent || "") === target.title);

    if (!element) {
      throw new Error("선택한 강의 차시를 찾을 수 없습니다.");
    }
    element.click();
    return { opening: true };
  }

  function finishAttendanceIfPresent() {
    if (location.pathname !== "/ilos/st/course/online_view_form.acl") {
      return { clicked: false };
    }
    const controls = Array.from(document.querySelectorAll("button, a, input[type='button'], input[type='submit']"));
    const control = controls.find((element) => {
      const label = String(element.textContent || element.value || "").replace(/\s+/g, "").trim();
      return label === "출석(종료)";
    });
    if (!control) {
      return { clicked: false };
    }
    control.click();
    return { clicked: true };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const supported = new Set([
      "NAV_GET_COURSES",
      "NAV_OPEN_COURSE",
      "NAV_SCAN_COURSE",
      "NAV_OPEN_LESSON",
      "NAV_FINISH_ATTENDANCE"
    ]);
    if (!supported.has(message.type)) {
      return false;
    }

    (async () => {
      if (message.type === "NAV_GET_COURSES") {
        sendResponse({ ok: true, courses: getCourses() });
        return;
      }
      if (message.type === "NAV_OPEN_COURSE") {
        sendResponse({ ok: true, ...openCourse(String(message.courseKey || "")) });
        return;
      }
      if (message.type === "NAV_SCAN_COURSE") {
        sendResponse({ ok: true, ...(await scanCourse(message.course || {})) });
        return;
      }
      if (message.type === "NAV_OPEN_LESSON") {
        sendResponse({ ok: true, ...(await openLesson(message.target || {})) });
        return;
      }
      if (message.type === "NAV_FINISH_ATTENDANCE") {
        sendResponse({ ok: true, ...finishAttendanceIfPresent() });
        return;
      }
    })().catch((error) => {
      sendResponse({ ok: false, error: error?.message || String(error) });
    });
    return true;
  });
})();
