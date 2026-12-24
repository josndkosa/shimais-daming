/* 《史脉·大明》多页共享外壳：导航、页眉、页脚、首页轮播、时间线与进度存储。 */

(function () {
  "use strict";

  const data = SITE_DATA;
  const page = document.body.dataset.page || "index";
  const app = document.getElementById("app");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const PROGRESS_KEY = "shimais-daming:progress:v1";
  const apiSetting = document.querySelector('meta[name="api-base"]')?.content.trim();
  const CHAT_API_BASE = (() => {
    if (apiSetting === "offline") return null;
    if (apiSetting === "same-origin") return location.origin;
    if (apiSetting) {
      try {
        const url = new URL(apiSetting, location.href);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
            (location.protocol === 'https:' && url.protocol !== 'https:')) return null;
        return url.href.replace(/\/$/, '');
      } catch { return null; }
    }
    return ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
      ? 'http://localhost:8000' : null;
  })();

  document.documentElement.lang = data.meta.lang;
  function chapterById(id) {
    return data.chapters.find((c) => c.id === id) || data.chapters[0];
  }
  function chapterNum(n) {
    const d = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
    if (n < 10) return d[n];
    if (n === 10) return "十";
    if (n < 20) return "十" + d[n % 10];
    return d[Math.floor(n / 10)] + "十" + (n % 10 ? d[n % 10] : "");
  }
  function selectedChapter() {
    return chapterById(new URLSearchParams(location.search).get("ch"));
  }
  const currentModule =
    data.modules.find((m) => m.id === page) ||
    (page === "relations" ? { title: data.relationsUI.headTitle } : null) ||
    (page === "qinli" ? { title: data.qinliUI.sectionTitle } : null) ||
    (page === "qinli-play" ? { title: (data.qinli.find((s) => s.id === new URLSearchParams(location.search).get("story")) || data.qinliUI).title || data.qinliUI.sectionTitle } : null) ||
    (page === "search" ? { title: data.searchUI.navTitle } : null) ||
    (page === "chapter" ? { title: data.chapterUI.series + " · " + selectedChapter().title } : null);
  document.title = currentModule
    ? currentModule.title + " · " + data.meta.title
    : data.meta.title;
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc && !metaDesc.getAttribute("content")) metaDesc.setAttribute("content", data.meta.description);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /* ---------- 进度存储：单一 key，读-改-写，多页共用 ---------- */

  const STORAGE_WRITE_ERR = "当前浏览器禁止写入本地存储（如隐私模式或空间已满），未能保存进度。";

  function isPlainObj(v) {
    return Boolean(v && typeof v === "object" && !Array.isArray(v));
  }

  function loadProgress() {
    try {
      const raw = localStorage.getItem(PROGRESS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return isPlainObj(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  /* ---------- 研读同步码：版本前缀 + UTF-8 Base64URL + CRC32，仅含白名单进度与脱敏对话摘要 ---------- */

  const SYNC_PREFIX = "SMDM1:";
  const SYNC_MAX_BYTES = 32768;

  function cleanChatTopic(value) {
    return typeof value === "string"
      ? value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "")
      : "";
  }

  function crc32Hex(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (let j = 0; j < 8; j++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
  }

  function bytesToBase64Url(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function base64UrlToBytes(text) {
    if (!/^[A-Za-z0-9\-_]+$/.test(text)) return null;
    const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
    let bin;
    try {
      bin = atob(padded);
    } catch {
      return null;
    }
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function sanitizeSyncProgress(raw) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;

    const validEvents = new Set(data.timeline.events.map((e) => e.id));
    if (raw.timeline && typeof raw.timeline === "object" && !Array.isArray(raw.timeline) && Array.isArray(raw.timeline.read)) {
      const read = [...new Set(raw.timeline.read.filter((id) => typeof id === "string" && validEvents.has(id)))];
      if (read.length) out.timeline = { read };
    }

    const decisionMap = new Map(data.decisions.map((sc) => [sc.id, sc]));
    if (raw.decisions && typeof raw.decisions === "object" && !Array.isArray(raw.decisions)) {
      const done = Array.isArray(raw.decisions.done)
        ? [...new Set(raw.decisions.done.filter((id) => typeof id === "string" && decisionMap.has(id)))]
        : [];
      const picks = {};
      if (raw.decisions.picks && typeof raw.decisions.picks === "object" && !Array.isArray(raw.decisions.picks)) {
        data.decisions.forEach((sc) => {
          const pick = raw.decisions.picks[sc.id];
          if (typeof pick === "string" && sc.choices.some((c) => c.key === pick)) {
            picks[sc.id] = pick;
          }
        });
      }
      if (done.length || Object.keys(picks).length) out.decisions = { done, picks };
    }

    const playableMap = new Map(data.qinli.filter((s) => s.playable).map((s) => [s.id, s]));
    if (raw.qinli && typeof raw.qinli === "object" && !Array.isArray(raw.qinli)) {
      const done = Array.isArray(raw.qinli.done)
        ? [...new Set(raw.qinli.done.filter((id) => typeof id === "string" && playableMap.has(id)))]
        : [];
      let current = null;
      const cur = raw.qinli.current;
      if (cur && typeof cur === "object" && !Array.isArray(cur) && typeof cur.storyId === "string" && playableMap.has(cur.storyId)) {
        const story = playableMap.get(cur.storyId);
        const sceneCount = Array.isArray(story.scenes) ? story.scenes.length : 0;
        const idx = cur.sceneIndex;
        if (Number.isInteger(idx) && idx >= 0 && idx <= sceneCount) {
          current = {
            storyId: cur.storyId,
            sceneIndex: idx,
            prestige: Number.isFinite(cur.prestige) ? Math.max(0, Math.min(100, cur.prestige)) : 50,
            morale: Number.isFinite(cur.morale) ? Math.max(0, Math.min(100, cur.morale)) : 50,
          };
          if (cur.sixC === true) current.sixC = true;
        }
      }
      if (done.length || current) {
        out.qinli = { done };
        if (current) out.qinli.current = current;
      }
    }

    if (raw.qinliEndings && typeof raw.qinliEndings === "object" && !Array.isArray(raw.qinliEndings)) {
      const endings = {};
      data.qinli.filter((s) => s.playable).forEach((story) => {
        const arr = raw.qinliEndings[story.id];
        if (!Array.isArray(arr)) return;
        const validEnds = new Set((Array.isArray(story.endings) ? story.endings : []).map((e) => e.id));
        const filtered = [...new Set(arr.filter((id) => typeof id === "string" && validEnds.has(id)))];
        if (filtered.length) endings[story.id] = filtered;
      });
      if (Object.keys(endings).length) out.qinliEndings = endings;
    }

    if (isPlainObj(raw.cards)) {
      const validCards = new Set(data.cards.map((c) => c.id));
      const viewed = Array.isArray(raw.cards.viewed)
        ? [...new Set(raw.cards.viewed.filter((id) => typeof id === "string" && validCards.has(id)))]
        : [];
      if (raw.cards.opened === true || viewed.length > 0) {
        out.cards = viewed.length > 0 ? { opened: true, viewed } : { opened: true };
      }
    }

    if (raw.quiz && typeof raw.quiz === "object" && !Array.isArray(raw.quiz)) {
      const qOut = {};
      if (Array.isArray(raw.quiz.picks)) {
        const picks = raw.quiz.picks.slice(0, data.quiz.length).map((pick, i) => {
          const q = data.quiz[i];
          return q && Number.isInteger(pick) && pick >= 0 && pick < q.options.length ? pick : null;
        });
        if (picks.length) qOut.picks = picks;
      }
      if (Number.isInteger(raw.quiz.score) && raw.quiz.score >= 0 && raw.quiz.score <= data.quiz.length) {
        qOut.score = raw.quiz.score;
      }
      if (raw.quiz.dims && typeof raw.quiz.dims === "object" && !Array.isArray(raw.quiz.dims)) {
        const dims = {};
        Object.keys(data.dimLabels).forEach((dim) => {
          const entry = raw.quiz.dims[dim];
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
          if (Number.isInteger(entry.hit) && Number.isInteger(entry.total) && entry.hit >= 0 && entry.total >= 0 && entry.hit <= entry.total) {
            dims[dim] = { hit: entry.hit, total: entry.total };
          }
        });
        if (Object.keys(dims).length) qOut.dims = dims;
      }
      if (Object.keys(qOut).length) out.quiz = qOut;
    }

    const validQuizIds = new Set(data.quiz.map((q) => q.id));
    if (Array.isArray(raw.quizWrong)) {
      const wrong = [...new Set(raw.quizWrong.filter((id) => typeof id === "string" && validQuizIds.has(id)))];
      if (wrong.length > 0 || (out.quiz && Number.isInteger(out.quiz.score))) out.quizWrong = wrong;
    }

    if (raw.chat && typeof raw.chat === "object" && !Array.isArray(raw.chat) && raw.chat.started === true) {
      out.chat = { started: true };
    }

    if (raw.lastRead && typeof raw.lastRead === "object" && !Array.isArray(raw.lastRead) && resolveLastRead(raw.lastRead)) {
      out.lastRead = { kind: raw.lastRead.kind, id: raw.lastRead.id };
    }

    const research = normalizeResearch(raw.research);
    if (research) out.research = research;

    return out;
  }

  function sanitizeSyncChatMem(raw, forStorage) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    data.chatFigures.forEach((fig) => {
      const entry = raw[fig.id];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
      const roundsNum = Number(entry.totalRounds);
      const totalRounds = Number.isFinite(roundsNum) && roundsNum > 0 ? Math.floor(roundsNum) : 0;
      const lastTopics = (Array.isArray(entry.lastTopics) ? entry.lastTopics : [])
        .map((t) => Array.from(cleanChatTopic(t)).slice(0, CHATMEM_TOPIC_MAX).join(""))
        .filter((t) => t.trim())
        .slice(-3);
      if (totalRounds > 0 || lastTopics.length > 0) {
        out[fig.id] = forStorage
          ? { history: [], totalRounds, lastTopics, lastVisit: 0 }
          : { totalRounds, lastTopics };
      }
    });
    return out;
  }

  function encodeSyncCode(progress, chatMem) {
    const payload = {
      v: 1,
      p: sanitizeSyncProgress(progress),
      m: sanitizeSyncChatMem(chatMem, false),
    };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    return SYNC_PREFIX + bytesToBase64Url(bytes) + "." + crc32Hex(bytes);
  }

  function decodeSyncCode(input) {
    const trimmed = typeof input === "string" ? input.trim() : "";
    if (!trimmed) return { ok: false, reason: "empty" };
    if (trimmed.length > SYNC_MAX_BYTES) return { ok: false, reason: "too_long" };
    if (!trimmed.startsWith(SYNC_PREFIX)) return { ok: false, reason: "invalid" };
    const body = trimmed.slice(SYNC_PREFIX.length);
    const dot = body.lastIndexOf(".");
    if (dot <= 0) return { ok: false, reason: "invalid" };
    const payloadPart = body.slice(0, dot);
    const checkPart = body.slice(dot + 1).toLowerCase();
    if (!/^[0-9a-f]{8}$/.test(checkPart)) return { ok: false, reason: "invalid" };
    const bytes = base64UrlToBytes(payloadPart);
    if (!bytes || crc32Hex(bytes) !== checkPart) return { ok: false, reason: "invalid" };
    let parsed;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return { ok: false, reason: "invalid" };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.v !== 1) {
      return { ok: false, reason: "invalid" };
    }
    return {
      ok: true,
      progress: sanitizeSyncProgress(parsed.p),
      chatMem: sanitizeSyncChatMem(parsed.m, true),
    };
  }

  /* ---------- 对话记忆存储：独立 key，与研读进度分开存放 ---------- */

  const CHATMEM_KEY = "shimais-daming:chatmem:v1";
  const CHATMEM_HISTORY_MAX = 30;
  const CHATMEM_TOPIC_MAX = 40;

  function loadChatMem() {
    try {
      const raw = localStorage.getItem(CHATMEM_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return isPlainObj(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveChatMem(map) {
    try {
      localStorage.setItem(CHATMEM_KEY, JSON.stringify(map));
      return true;
    } catch {
      /* 隐私模式等写入失败时保持只读体验 */
      return false;
    }
  }

  function chatTier(rounds) {
    const n = Number(rounds) || 0;
    if (n < 5) return "初见";
    if (n < 15) return "相熟";
    return "深谈";
  }

  function writeProgress(p) {
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
      return true;
    } catch {
      return false;
    }
  }

  function updateProgress(mutate) {
    const p = loadProgress();
    mutate(p);
    return writeProgress(p);
  }

  /* ---------- 个人研读线索：统一校验与记录，沿用 progress 单 key ---------- */

  const RESEARCH_NOTE_MAX = 200;

  function cleanResearchNote(value) {
    if (typeof value !== "string") return "";
    // 先将换行、制表与行分隔符规范为空格，再移除其余控制字符并折叠空白
    const spaced = value.replace(/[\r\n\t\u2028\u2029]+/g, " ");
    const cleaned = cleanChatTopic(spaced).replace(/\s+/g, " ").trim();
    return Array.from(cleaned).slice(0, RESEARCH_NOTE_MAX).join("").trim();
  }

  function normalizeResearch(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const activeId = data.researchThreads.some((thread) => thread.id === value.activeId) ? value.activeId : null;
    const byId = {};
    if (value.byId && typeof value.byId === "object" && !Array.isArray(value.byId)) {
      data.researchThreads.forEach((thread) => {
        const entry = value.byId[thread.id];
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
        const valid = new Set(thread.slots.flatMap((slot) => slot.keys));
        const evidence = Array.isArray(entry.evidence)
          ? [...new Set(entry.evidence.filter((key) => typeof key === "string" && valid.has(key)))]
          : [];
        const normalized = { evidence, updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0 };
        const note = cleanResearchNote(entry.note);
        if (note) normalized.note = note;
        byId[thread.id] = normalized;
      });
    }
    return activeId && byId[activeId] ? { activeId, byId } : null;
  }

  function researchThread(id) {
    return data.researchThreads.find((thread) => thread.id === id) || null;
  }

  function saveResearchNote(id, rawNote) {
    const thread = researchThread(id);
    if (!thread) return { ok: false, reason: "invalid" };
    const p = loadProgress();
    const state = normalizeResearch(p.research);
    if (!state || !state.byId[id]) return { ok: false, reason: "missing" };
    const note = cleanResearchNote(rawNote);
    if (note) state.byId[id].note = note;
    else delete state.byId[id].note;
    state.byId[id].updatedAt = Date.now();
    p.research = state;
    if (!writeProgress(p)) return { ok: false, reason: "storage" };
    return { ok: true, note };
  }

  function evidenceSlot(thread, key) {
    return thread ? thread.slots.findIndex((slot) => slot.keys.includes(key)) : -1;
  }

  function startResearchThread(id) {
    const thread = researchThread(id);
    if (!thread) return false;
    const p = loadProgress();
    const state = normalizeResearch(p.research) || { byId: {} };
    if (!state.byId[id]) state.byId[id] = { evidence: [], updatedAt: 0 };
    state.activeId = id;
    state.byId[id].updatedAt = Date.now();
    p.research = state;
    return writeProgress(p);
  }

  function researchFootprintCount(thread) {
    const p = loadProgress();
    const read = isPlainObj(p.timeline) && Array.isArray(p.timeline.read) ? p.timeline.read : [];
    const decisions = isPlainObj(p.decisions) && Array.isArray(p.decisions.done) ? p.decisions.done : [];
    const stories = isPlainObj(p.qinli) && Array.isArray(p.qinli.done) ? p.qinli.done : [];
    const validCards = new Set(data.cards.map((c) => c.id));
    const cards = isPlainObj(p.cards) && Array.isArray(p.cards.viewed)
      ? p.cards.viewed.filter((id) => typeof id === "string" && validCards.has(id))
      : [];
    const mem = loadChatMem();
    const chats = data.chatFigures
      .filter((f) => isPlainObj(mem[f.id]) && Number.isFinite(Number(mem[f.id].totalRounds)) && Number(mem[f.id].totalRounds) > 0)
      .map((f) => "chat:" + f.id);
    const known = new Set([
      ...read.map((id) => "event:" + id),
      ...decisions.map((id) => "decision:" + id),
      ...stories.map((id) => "story:" + id),
      ...cards.map((id) => "card:" + id),
      ...chats,
    ]);
    return thread.slots.filter((slot) => slot.keys.some((key) => known.has(key))).length;
  }

  function activeResearch() {
    const state = normalizeResearch(loadProgress().research);
    if (!state) return null;
    const thread = researchThread(state.activeId);
    const entry = state.byId[state.activeId];
    if (!thread || !entry) return null;
    const filled = thread.slots.map((slot) => slot.keys.some((key) => entry.evidence.includes(key)));
    return { thread, entry, filled, complete: filled.every(Boolean) };
  }

  function showResearchEcho(thread, repeated) {
    let echo = document.querySelector(".research-echo");
    if (!echo) {
      echo = el("div", "research-echo");
      echo.setAttribute("role", "status");
      echo.setAttribute("aria-live", "polite");
      document.body.appendChild(echo);
    }
    echo.replaceChildren();
    echo.appendChild(el("span", "research-echo-text", repeated ? data.researchUI.recorded : data.researchUI.echo.replace("{title}", thread.shortTitle)));
    if (!repeated) {
      const link = el("a", "research-echo-link", "查看线索");
      link.href = "profile.html";
      echo.appendChild(link);
    }
    echo.hidden = false;
    clearTimeout(showResearchEcho.timer);
    showResearchEcho.timer = setTimeout(() => { echo.hidden = true; }, 4000);
  }

  function researchMarkerKey(entry) {
    if (entry.kind === "timeline") return "event:" + entry.id;
    if (entry.kind === "source") return "review:" + entry.id;
    return null;
  }

  function canFillResearchSlot(key) {
    const current = activeResearch();
    if (!current) return false;
    const slot = evidenceSlot(current.thread, key);
    return slot >= 0 && !current.filled[slot];
  }

  function recordThreadEvidence(key) {
    const current = activeResearch();
    if (!current || typeof key !== "string") return { ok: false };
    const slot = evidenceSlot(current.thread, key);
    if (slot < 0) return { ok: false };
    const repeated = current.entry.evidence.includes(key);
    if (repeated) {
      showResearchEcho(current.thread, true);
      return { ok: true, repeated: true, slot };
    }
    const p = loadProgress();
    const state = normalizeResearch(p.research);
    if (!state) return { ok: false };
    const entry = state.byId[state.activeId];
    entry.evidence.push(key);
    entry.updatedAt = Date.now();
    p.research = state;
    if (!writeProgress(p)) return { ok: false };
    showResearchEcho(current.thread, false);
    return { ok: true, repeated: false, slot };
  }

  /* ---------- 结局图鉴：抵达即登记，沿用 progress 单 key ---------- */

  function qinliEndingsMap() {
    const p = loadProgress();
    return isPlainObj(p.qinliEndings) ? p.qinliEndings : {};
  }
  function recordEnding(storyId, eid) {
    updateProgress((p) => {
      p.qinliEndings = isPlainObj(p.qinliEndings) ? p.qinliEndings : {};
      const arr = Array.isArray(p.qinliEndings[storyId]) ? p.qinliEndings[storyId] : [];
      if (!arr.includes(eid)) arr.push(eid);
      p.qinliEndings[storyId] = arr;
    });
  }
  function collectedEndingCount() {
    const map = qinliEndingsMap();
    let n = 0;
    data.qinli.forEach((s) => {
      const arr = Array.isArray(map[s.id]) ? map[s.id] : [];
      (s.endings || []).forEach((e) => {
        if (arr.includes(e.id)) n++;
      });
    });
    return n;
  }
  function totalEndingCount() {
    return data.qinli.reduce((n, s) => n + (s.endings || []).length, 0);
  }

  function readIds() {
    const p = loadProgress();
    const raw = isPlainObj(p.timeline) && Array.isArray(p.timeline.read) ? p.timeline.read : [];
    const valid = new Set(data.timeline.events.map((ev) => ev.id));
    return [...new Set(raw.filter((id) => typeof id === "string" && valid.has(id)))];
  }

  function markRead(id) {
    if (!resolveLastRead({ kind: "timeline", id })) return;
    updateProgress((p) => {
      p.timeline = isPlainObj(p.timeline) ? p.timeline : {};
      p.timeline.read = Array.isArray(p.timeline.read) ? p.timeline.read : [];
      if (!p.timeline.read.includes(id)) p.timeline.read.push(id);
    });
    markLastRead("timeline", id);
    recordThreadEvidence("event:" + id);
  }

  function resolveLastRead(record) {
    if (!record || typeof record.id !== "string") return null;
    let item;
    if (record.kind === "timeline") {
      item = data.timeline.events.find((e) => e.id === record.id);
      return item ? { label: item.title, href: "timeline.html?event=" + item.id } : null;
    }
    if (record.kind === "card") {
      item = data.cards.find((c) => c.id === record.id);
      return item ? { label: item.name, href: "cards.html?card=" + item.id } : null;
    }
    if (record.kind === "qinli") {
      item = data.qinli.find((s) => s.playable && s.id === record.id);
      return item ? { label: item.title, href: "qinli-play.html?story=" + item.id } : null;
    }
    return null;
  }

  function markLastRead(kind, id) {
    if (!resolveLastRead({ kind, id })) return;
    updateProgress((p) => { p.lastRead = { kind, id }; });
  }

  function buildTopicPath(activeHref) {
    const section = el("section", "topic-path");
    section.setAttribute("aria-label", data.topic.title);
    section.appendChild(el("h3", "topic-title", "专题 · " + data.topic.title));
    const active = data.topic.steps.findIndex((step) => step.href === activeHref);
    if (active >= 0) section.appendChild(el("p", "topic-goal", "本步目标：" + data.topic.steps[active].goal));
    const steps = el("ol", "topic-steps");
    data.topic.steps.forEach((step, i) => {
      const item = el("li", i === active ? "is-current" : "");
      const link = el("a", "topic-link", step.label);
      link.href = step.href;
      if (/^qinli(-play)?\.html/.test(link.getAttribute("href"))) { link.target = "_blank"; link.rel = "noopener"; }
      link.title = step.goal;
      if (i === active) link.setAttribute("aria-current", "step");
      item.appendChild(link);
      steps.appendChild(item);
    });
    section.appendChild(steps);
    if (active >= 0 && active < data.topic.steps.length - 1) {
      const next = data.topic.steps[active + 1];
      const link = el("a", "topic-next", "下一步：" + next.label + " — " + next.goal);
      link.href = next.href;
      if (/^qinli(-play)?\.html/.test(link.getAttribute("href"))) { link.target = "_blank"; link.rel = "noopener"; }
      section.appendChild(link);
    }
    return section;
  }

  function chatState() {
    const p = loadProgress();
    const c = isPlainObj(p.chat) ? p.chat : {};
    return { started: !!c.started };
  }

  function markChatStarted() {
    if (chatState().started) return;
    updateProgress((p) => {
      p.chat = { started: true };
    });
  }

  /* ---------- 固定顶部导航 ---------- */

  function renderNav() {
    const nav = el("header", "site-nav");
    const inner = el("div", "nav-inner");

    const brand = el("a", "nav-brand");
    brand.href = "index.html";
    const brandParts = data.meta.title.split("·");
    brand.appendChild(el("span", "nav-brand-a", brandParts[0]));
    brand.appendChild(el("span", "nav-brand-dot", "·"));
    brand.appendChild(el("span", "nav-brand-b", brandParts[1]));
    inner.appendChild(brand);

    const links = el("nav", "nav-links");
    links.setAttribute("aria-label", data.modulesLabel);
    const navItems = [{ id: "index", page: "index.html", title: "首页" }];
    data.modules.forEach((m) => {
      navItems.push(m);
      if (m.id === "timeline") {
        navItems.push({ id: "relations", page: "relations.html", title: data.relationsUI.navTitle });
      }
      if (m.id === "decision") {
        navItems.push({ id: "qinli", page: "qinli.html", title: data.qinliUI.navTitle });
      }
      if (m.id === "cards") {
        navItems.push({ id: "search", page: "search.html", title: data.searchUI.navTitle });
      }
    });
    navItems.forEach((m) => {
      const a = el("a", "nav-link");
      a.href = m.page;
      a.appendChild(el("span", "nav-full", m.title));
      if (m.short) a.appendChild(el("span", "nav-short", m.short));
      if (m.id === page) {
        a.classList.add("is-current");
        a.setAttribute("aria-current", "page");
      }
      links.appendChild(a);
    });
    links.setAttribute("aria-describedby", "nav-scroll-hint");
    inner.appendChild(links);
    const hint = el("span", "nav-scroll-hint", "栏目可横向滑动");
    hint.id = "nav-scroll-hint";
    inner.appendChild(hint);
    nav.appendChild(inner);
    document.body.prepend(nav);

    /* 顶栏单行横滑后高度仍可能随字号变化，实测高度同步给 --nav-h，供正文偏移与吸顶组件使用 */
    const syncNavHeight = () => {
      document.documentElement.style.setProperty("--nav-h", nav.offsetHeight + "px");
      requestAnimationFrame(() => {
        const active = links.querySelector('[aria-current="page"]');
        if (!active) return;
        const viewport = links.getBoundingClientRect();
        const item = active.getBoundingClientRect();
        // 只改变导航内部横向位置，不调用会移动整页的 scrollIntoView。
        if (item.left < viewport.left) links.scrollLeft -= viewport.left - item.left + 8;
        else if (item.right > viewport.right) links.scrollLeft += item.right - viewport.right + 8;
      });
    };
    syncNavHeight();
    if ("ResizeObserver" in window) {
      new ResizeObserver(syncNavHeight).observe(nav);
    } else {
      window.addEventListener("resize", syncNavHeight);
    }
  }

  /* ---------- 窄幅页眉区 ---------- */

  function renderPageHead(title, hint) {
    const head = el("div", "page-head");
    const inner = el("div", "page-head-inner container");
    inner.appendChild(el("span", "head-rule"));
    inner.appendChild(el("h1", "head-title", title));
    if (hint) inner.appendChild(el("p", "head-hint", hint));
    head.appendChild(inner);
    return head;
  }

  /* ---------- 页脚 ---------- */

  function renderFooter() {
    const footer = el("footer", "site-footer");
    const inner = el("div", "container footer-inner");
    inner.appendChild(el("p", "footer-series", data.footer.series));
    inner.appendChild(el("p", "footer-note", data.footer.note));
    footer.appendChild(inner);
    return footer;
  }

  /* ---------- 首页轮播 ---------- */

  function buildCarousel() {
    const slides = data.slides;
    const region = el("section", "carousel");
    region.setAttribute("role", "region");
    region.setAttribute("aria-roledescription", "carousel");
    region.setAttribute("aria-label", data.carouselLabel);
    region.tabIndex = 0;

    let idx = 0;
    let timer = null;

    const imgNodes = [];
    const slideNodes = slides.map((s, i) => {
      const isPortrait = /02-taizu/.test(s.img);
      const slide = el("div", "slide" + (isPortrait ? " slide-frame" : " slide-cover"));
      slide.setAttribute("role", "group");
      slide.setAttribute("aria-roledescription", "slide");
      slide.setAttribute("aria-label", (i + 1) + " / " + slides.length);

      const img = el("img");
      if (i === 0) img.src = s.img;
      else img.dataset.src = s.img;
      img.alt = s.headline;
      img.decoding = "async";
      img.draggable = false;
      imgNodes.push(img);
      if (isPortrait) {
        const frame = el("div", "frame-wrap");
        frame.appendChild(img);
        slide.appendChild(frame);
      } else {
        slide.appendChild(img);
      }
      slide.appendChild(el("div", "slide-scrim"));

      const copy = el("div", "slide-copy container");
      copy.appendChild(el("h2", "slide-headline", s.headline));
      copy.appendChild(el("p", "slide-sub", s.sub));
      slide.appendChild(copy);

      region.appendChild(slide);
      return slide;
    });

    function ensureLoaded(i) {
      const img = imgNodes[i];
      if (img && !img.getAttribute("src") && img.dataset.src) img.src = img.dataset.src;
    }
    const loadRemaining = () => {
      for (let i = 1; i < imgNodes.length; i++) ensureLoaded(i);
    };
    if ("requestIdleCallback" in window) window.requestIdleCallback(loadRemaining, { timeout: 3000 });
    else setTimeout(loadRemaining, 1500);

    const prev = el("button", "car-arrow car-prev");
    prev.type = "button";
    prev.setAttribute("aria-label", data.carouselPrev);
    prev.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M15 4 L7 12 L15 20" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
    const next = el("button", "car-arrow car-next");
    next.type = "button";
    next.setAttribute("aria-label", data.carouselNext);
    next.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 4 L17 12 L9 20" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';

    const dots = el("div", "car-dots");
    const dotNodes = slides.map((s, i) => {
      const d = el("button", "car-dot");
      d.type = "button";
      d.setAttribute("aria-label", data.carouselDot.replace("%n", String(i + 1)));
      d.addEventListener("click", () => {
        go(i);
        restart();
      });
      dots.appendChild(d);
      return d;
    });

    region.append(prev, next, dots);

    function paint() {
      slideNodes.forEach((n, i) => {
        n.classList.toggle("is-active", i === idx);
        n.setAttribute("aria-hidden", i === idx ? "false" : "true");
      });
      dotNodes.forEach((n, i) => {
        n.classList.toggle("is-active", i === idx);
        if (i === idx) n.setAttribute("aria-current", "true");
        else n.removeAttribute("aria-current");
      });
    }

    function go(n) {
      idx = (n + slides.length) % slides.length;
      ensureLoaded(idx);
      paint();
    }

    function stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    }

    function start() {
      stop();
      if (document.hidden || reducedMotion.matches) return;
      timer = setInterval(() => go(idx + 1), 6000);
    }

    function restart() {
      start();
    }

    prev.addEventListener("click", () => {
      go(idx - 1);
      restart();
    });
    next.addEventListener("click", () => {
      go(idx + 1);
      restart();
    });

    document.addEventListener("visibilitychange", () => {
      document.hidden ? stop() : start();
    });
    region.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        go(idx - 1);
        restart();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        go(idx + 1);
        restart();
      }
    });

    let touchX = 0;
    let touchY = 0;
    region.addEventListener(
      "touchstart",
      (e) => {
        touchX = e.changedTouches[0].clientX;
        touchY = e.changedTouches[0].clientY;
      },
      { passive: true }
    );
    region.addEventListener(
      "touchend",
      (e) => {
        const dx = e.changedTouches[0].clientX - touchX;
        const dy = e.changedTouches[0].clientY - touchY;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
          go(idx + (dx < 0 ? 1 : -1));
          restart();
        }
      },
      { passive: true }
    );

    paint();
    start();
    return region;
  }

  /* ---------- 首页每日一史料 ---------- */

  function beijingDay(now = new Date()) {
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).formatToParts(now);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const year = Number(values.year);
    const month = Number(values.month);
    const day = Number(values.day);
    const dayOfYear = Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86400000) + 1;
    return { year, month, day, dayOfYear };
  }

  function selectDailyMaterial(materials, now = new Date()) {
    const day = beijingDay(now);
    return { day, material: materials[(day.dayOfYear - 1) % 48] };
  }

  function materialExcerpt(text) {
    let firstSentence = text.match(/^.*?[。！？]/u)?.[0] || text;
    const openQuote = firstSentence.indexOf("「");
    if (openQuote >= 0 && !firstSentence.includes("」", openQuote + 1)) {
      const closeQuote = text.indexOf("」", openQuote + 1);
      const quoted = closeQuote >= 0 ? text.slice(0, closeQuote + 1) : "";
      if (quoted && Array.from(quoted).length <= 60) firstSentence = quoted;
    }
    const candidate = Array.from(firstSentence).length >= 40 ? firstSentence : text;
    const chars = Array.from(candidate);
    return chars.length > 60 ? chars.slice(0, 60).join("").trimEnd() + "…" : candidate;
  }

  async function renderDailyMaterial(slot, now = new Date()) {
    try {
      const response = await fetch("materials.json");
      if (!response.ok) throw new Error("materials unavailable");
      const payload = await response.json();
      const canonicalIds = new Set(SEARCH_INDEX.filter((entry) => entry.kind === "source").map((entry) => {
        const figure = new URLSearchParams(entry.target.split("?")[1]).get("figure");
        return figure + "/" + entry.id;
      }));
      if (!payload || !Array.isArray(payload.sources) || payload.sources.length !== 48 || canonicalIds.size !== 48 ||
          !payload.sources.every((s) => s && typeof s.id === "string" && canonicalIds.has(s.id) &&
            typeof s.title === "string" && s.title.trim().length > 0 &&
            typeof s.text === "string" && s.text.trim().length > 0 &&
            typeof s.source === "string" && s.source.trim().length > 0 &&
            typeof s.figure === "string" && data.chatFigures.some((f) => f.id === s.figure))) {
        throw new Error("invalid materials");
      }
      if (new Set(payload.sources.map((s) => s.id)).size !== payload.sources.length) throw new Error("duplicate materials");
      const materials = payload.sources.slice().sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      const { day, material } = selectDailyMaterial(materials, now);
      const person = data.chatFigures.find((f) => f.id === material.figure);
      const card = el("a", "daily-material");
      card.href = "search.html?source=" + encodeURIComponent(material.id);
      card.target = "_blank";
      card.rel = "noopener";
      card.setAttribute("aria-label", "每日一史料：" + material.title + "，" + person.name);
      const copy = el("div", "daily-copy");
      copy.appendChild(el("p", "daily-label", "每日一史料 · " + day.month + "月" + day.day + "日"));
      copy.appendChild(el("h2", "daily-title", material.title));
      copy.appendChild(el("p", "daily-excerpt", materialExcerpt(material.text)));
      const meta = el("div", "daily-meta");
      meta.appendChild(el("span", "daily-person", person.name));
      const arrow = el("span", "daily-arrow", "→");
      arrow.setAttribute("aria-hidden", "true");
      meta.appendChild(arrow);
      card.append(copy, meta);
      slot.replaceChildren(card);
      slot.hidden = false;
    } catch {
      slot.remove();
    }
  }

  /* ---------- 首页 ---------- */

  function renderIndex() {
    const start = el("section", "topic-start container");
    const copy = el("div");
    copy.appendChild(el("p", "topic-title", "第一次来？从一个制度问题开始"));
    copy.appendChild(el("p", "topic-goal", data.topic.title + " · 读背景、试处境、做迁移、回材料"));
    const begin = el("a", "cta-button cta-gold", "开始一条鞭法专题");
    begin.href = data.topic.steps[0].href;
    if (/^qinli(-play)?\.html/.test(begin.getAttribute("href"))) { begin.target = "_blank"; begin.rel = "noopener"; }
    start.append(copy, begin);
    const last = resolveLastRead(loadProgress().lastRead);
    if (last) {
      const resume = el("a", "topic-next", "继续上次：" + last.label);
      resume.href = last.href;
      if (/^qinli(-play)?\.html/.test(resume.getAttribute("href"))) { resume.target = "_blank"; resume.rel = "noopener"; }
      start.appendChild(resume);
    }
    const currentResearch = activeResearch();
    if (currentResearch && !currentResearch.complete) {
      const threadLink = el("a", "topic-next research-resume", data.researchUI.continue);
      threadLink.href = "profile.html";
      start.appendChild(threadLink);
    }
    app.appendChild(start);
    app.appendChild(buildCarousel());
    const dailySlot = el("div", "daily-material-slot container");
    dailySlot.hidden = true;
    app.appendChild(dailySlot);
    renderDailyMaterial(dailySlot);

    const question = el("section", "question-section container");
    const block = el("div", "question-block");
    block.appendChild(el("p", "main-question", data.hero.question));
    block.appendChild(el("p", "question-note", data.hero.questionNote));
    question.appendChild(block);
    const ctaModule = data.modules.find((m) => m.id === data.hero.ctaTarget);
    const cta = el("a", "cta-button", data.hero.cta);
    cta.href = ctaModule ? ctaModule.page : "timeline.html";
    question.appendChild(cta);
    app.appendChild(question);

    const chEntry = el("section", "ch-entry container");
    chEntry.appendChild(el("h2", "ch-entry-title", data.chapterUI.entryTitle));
    chEntry.appendChild(el("p", "ch-entry-desc", data.chapterUI.entryDesc));
    const chBtn = el("a", "cta-button", data.chapterUI.entryBtn);
    chBtn.href = "chapter.html";
    chBtn.target = "_blank";
    chBtn.rel = "noopener";
    chEntry.appendChild(chBtn);
    const chSecond = el("a", "ch-entry-second", data.chapterUI.secondLink);
    chSecond.href = "chapter.html?ch=" + data.chapters[1].id;
    chSecond.target = "_blank";
    chSecond.rel = "noopener";
    chEntry.appendChild(chSecond);
    const chThird = el("a", "ch-entry-second", data.chapterUI.thirdLink);
    chThird.href = "chapter.html?ch=" + data.chapters[2].id;
    chThird.target = "_blank";
    chThird.rel = "noopener";
    chEntry.appendChild(chThird);
    const chFourth = el("a", "ch-entry-second", data.chapterUI.fourthLink);
    chFourth.href = "chapter.html?ch=" + data.chapters[3].id;
    chFourth.target = "_blank";
    chFourth.rel = "noopener";
    chEntry.appendChild(chFourth);
    const chFifth = el("a", "ch-entry-second", data.chapterUI.fifthLink);
    chFifth.href = "chapter.html?ch=" + data.chapters[4].id;
    chFifth.target = "_blank";
    chFifth.rel = "noopener";
    chEntry.appendChild(chFifth);
    const chSixth = el("a", "ch-entry-second", data.chapterUI.sixthLink);
    chSixth.href = "chapter.html?ch=" + data.chapters[5].id;
    chSixth.target = "_blank";
    chSixth.rel = "noopener";
    chEntry.appendChild(chSixth);
    const chSeventh = el("a", "ch-entry-second", data.chapterUI.seventhLink);
    chSeventh.href = "chapter.html?ch=" + data.chapters[6].id;
    chSeventh.target = "_blank";
    chSeventh.rel = "noopener";
    chEntry.appendChild(chSeventh);
    const chEighth = el("a", "ch-entry-second", data.chapterUI.finaleLink);
    chEighth.href = "chapter.html?ch=" + data.chapters[7].id;
    chEighth.target = "_blank";
    chEighth.rel = "noopener";
    chEntry.appendChild(chEighth);
    app.appendChild(chEntry);

    const entries = el("section", "entries-section container");
    const head = el("div", "section-head");
    head.appendChild(el("h2", "section-title", data.modulesLabel));
    head.appendChild(el("p", "section-hint", data.modulesHint));
    entries.appendChild(head);

    const list = el("div", "entry-list");
    data.modules.forEach((m, i) => {
      const a = el("a", "entry-block");
      a.href = m.page;
      if (/^qinli(-play)?\.html/.test(a.getAttribute("href"))) { a.target = "_blank"; a.rel = "noopener"; }
      a.appendChild(el("span", "entry-index", String(i + 1).padStart(2, "0")));
      a.appendChild(el("h3", "entry-title", m.title));
      a.appendChild(el("p", "entry-desc", m.desc));
      list.appendChild(a);
    });
    entries.appendChild(list);
    app.appendChild(entries);
  }

  /* ---------- 时间线 ---------- */

  function renderTerritory() {
    const ui = data.territory;
    const geometry = typeof TERRITORY_GEOMETRY !== "undefined" ? TERRITORY_GEOMETRY : null;
    const statesOk = ui && Array.isArray(ui.states) && ui.states.length > 0 && ui.states.every((s) =>
      s && typeof s.id === "string" && typeof s.label === "string" && typeof s.note === "string" &&
      Number.isFinite(s.year) && Array.isArray(s.show) && Array.isArray(s.range) && s.range.length === 2);
    const textsOk = ui && ["title", "legend", "disclaimer", "readingNote"].every((k) => typeof ui[k] === "string");
    const geoOk = geometry && typeof geometry.viewBox === "string" && typeof geometry.base === "string" &&
      Array.isArray(geometry.overlays) && Array.isArray(geometry.labels) && Array.isArray(geometry.sources);
    if (!statesOk || !textsOk || !geoOk) {
      console.warn("版图数据缺失或结构不合法，版图板块不渲染；时间线照常。");
      return null;
    }
    const section = el("section", "tm-section");
    section.setAttribute("aria-labelledby", "territory-heading");
    const heading = el("h2", "section-title tm-heading", ui.title);
    heading.id = "territory-heading";
    section.appendChild(heading);
    const linkNote = el("p", "tm-link-note");
    linkNote.hidden = true;
    section.appendChild(linkNote);
    const link = { states: ui.states, onManual: null, highlightId: null };

    const controls = el("div", "tm-states");
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", "切换疆域阶段");
    const buttons = new Map();
    ui.states.forEach((state) => {
      const button = el("button", "tm-state");
      button.type = "button";
      button.appendChild(el("span", "tm-state-year", String(state.year)));
      button.appendChild(el("span", "tm-state-label", state.label));
      button.setAttribute("aria-controls", "territory-stage");
      button.addEventListener("click", () => onManualClick(state));
      controls.appendChild(button);
      buttons.set(state.id, button);
    });
    const allBtn = el("button", "tm-state-all", "全部");
    allBtn.type = "button";
    allBtn.addEventListener("click", () => link.clearLink());
    controls.appendChild(allBtn);
    section.appendChild(controls);
    section.appendChild(el("p", "tm-scroll-hint", "左右滑动可查看全部六个阶段"));

    function svgEl(tag, attrs = {}, text) {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
      if (text != null) node.textContent = text;
      return node;
    }
    const stage = el("div", "tm-stage");
    stage.id = "territory-stage";
    const map = svgEl("svg", { class: "tm-map", viewBox: geometry.viewBox, role: "img", "aria-labelledby": "territory-map-title territory-map-desc" });
    const mapTitle = svgEl("title", { id: "territory-map-title" });
    map.append(mapTitle, svgEl("desc", { id: "territory-map-desc" }, ui.disclaimer + ui.readingNote));
    const defs = svgEl("defs");
    const hatch = svgEl("pattern", { id: "territory-hatch", class: "tm-hatch-pattern", width: 10, height: 10, patternUnits: "userSpaceOnUse" });
    hatch.appendChild(svgEl("path", { d: "M-2 2L2-2M0 10L10 0M8 12L12 8", class: "tm-hatch-line" }));
    defs.appendChild(hatch);
    map.appendChild(defs);
    const base = svgEl("g", { class: "tm-base" });
    base.appendChild(svgEl("path", { class: "tm-core", d: geometry.base }));
    map.appendChild(base);

    const layerNodes = new Map();
    const layers = svgEl("g", { class: "tm-layers" });
    geometry.overlays.forEach((overlay) => {
      const group = svgEl("g", { class: "tm-layer overlay-" + overlay.id, "data-overlay": overlay.id });
      if (overlay.id === "yunnan-contested") {
        group.appendChild(svgEl("path", { class: "tm-contested-ground", d: overlay.d }));
      }
      group.appendChild(svgEl("path", { class: "tm-shape tm-" + overlay.kind, d: overlay.d }));
      (overlay.forts || []).forEach((fort) => {
        group.appendChild(svgEl("rect", { class: "tm-fort", x: fort.x - 3, y: fort.y - 3, width: 6, height: 6 }));
      });
      layers.appendChild(group);
      layerNodes.set(overlay.id, group);
    });
    map.appendChild(layers);
    const placeNodes = [];
    geometry.labels.forEach((place) => {
      const text = svgEl("text", { class: "tm-place", x: place.x, y: place.y, "text-anchor": place.anchor || "middle" }, place.text);
      map.appendChild(text);
      placeNodes.push({ node: text, overlay: place.overlay });
    });
    const nominal = svgEl("text", { class: "tm-nominal", x: 30, y: 786, "text-anchor": "start" }, "羁縻 · 名义统辖");
    map.appendChild(nominal);
    stage.appendChild(map);

    const copy = el("div", "tm-copy");
    const summary = el("div", "tm-summary");
    summary.setAttribute("aria-live", "polite");
    summary.setAttribute("aria-atomic", "true");
    const year = el("p", "tm-year");
    const label = el("h3", "tm-label");
    const note = el("p", "tm-note");
    summary.append(year, label, note);
    const eventTitle = el("h4", "tm-event-title");
    const events = el("ul", "tm-events");
    const empty = el("p", "tm-empty", "本站时间线暂无此段事件");
    copy.append(summary, eventTitle, events, empty);
    stage.appendChild(copy);
    section.appendChild(stage);
    const foot = el("div", "tm-foot");
    foot.appendChild(el("p", "tm-legend", ui.legend));
    foot.appendChild(el("p", "tm-reading-note", ui.readingNote));
    foot.appendChild(el("p", "tm-disclaimer", ui.disclaimer));
    const sourceLine = el("p", "tm-sources", "轮廓资料：");
    geometry.sources.forEach((source, i) => {
      if (i) sourceLine.appendChild(el("span", "", " · "));
      const link = el("a", "tm-source", source.name);
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = [source.license, source.detail].filter(Boolean).join("；");
      sourceLine.appendChild(link);
    });
    foot.appendChild(sourceLine);
    section.appendChild(foot);

    function selectState(state) {
      mapTitle.textContent = state.year + " · " + state.label + "，疆域大势示意";
      map.classList.toggle("is-fallen", state.id === "1644");
      layerNodes.forEach((node, id) => {
        const visible = state.show.includes(id);
        node.classList.toggle("is-visible", visible);
        node.setAttribute("aria-hidden", String(!visible));
      });
      placeNodes.forEach(({ node, overlay }) => {
        const visible = !overlay || state.show.includes(overlay);
        node.classList.toggle("is-hidden", !visible);
        node.setAttribute("aria-hidden", String(!visible));
      });
      const hasNominal = state.show.includes("jimi") || state.show.includes("nuergan");
      nominal.classList.toggle("is-hidden", !hasNominal);
      nominal.setAttribute("aria-hidden", String(!hasNominal));
      buttons.forEach((button, id) => {
        button.classList.toggle("is-current", state.id === id);
        button.setAttribute("aria-pressed", String(state.id === id));
      });
      year.textContent = String(state.year);
      label.textContent = state.label;
      note.textContent = state.note;
      eventTitle.textContent = state.range.join("–") + " · 本站事件";
      events.replaceChildren();
      const matches = data.timeline.events.filter((event) => state.range[0] <= Number(event.year) && Number(event.year) <= state.range[1]);
      matches.forEach((event) => {
        const item = el("li", "tm-event");
        const link = el("a", "tm-event-link", event.year + " · " + event.title);
        link.href = "timeline.html?event=" + event.id;
        item.appendChild(link);
        events.appendChild(item);
      });
      empty.hidden = matches.length > 0;
    }
    function setLinkNote(text) {
      if (!text) {
        linkNote.hidden = true;
        linkNote.textContent = "";
        return;
      }
      linkNote.textContent = text;
      linkNote.hidden = false;
      linkNote.classList.remove("is-flash");
      void linkNote.offsetWidth;
      linkNote.classList.add("is-flash");
    }
    function onManualClick(state) {
      if (link.highlightId === state.id) {
        link.highlightId = null;
        selectState(state);
        setLinkNote(null);
        if (link.onManual) link.onManual(null);
      } else {
        link.highlightId = state.id;
        selectState(state);
        setLinkNote("正显示 " + state.label + " 时段的事件");
        if (link.onManual) link.onManual(state);
      }
    }
    link.followEvent = (y) => {
      const state = ui.states.find((s) => s.range[0] <= y && y <= s.range[1]);
      if (!state) return;
      if (link.highlightId) {
        link.highlightId = null;
        if (link.onManual) link.onManual(null);
      }
      selectState(state);
      setLinkNote("已随事件年份切换至 " + state.label);
    };
    link.clearLink = () => {
      link.highlightId = null;
      setLinkNote(null);
      if (link.onManual) link.onManual(null);
    };
    section.territoryLink = link;
    selectState(ui.states[0]);
    return section;
  }

  function renderTimeline() {
    const tl = data.timeline;
    app.appendChild(renderPageHead(currentModule.title, currentModule.tagline));

    const ctx = el("div", "tl-context");
    const ctxInner = el("div", "container tl-context-inner");
    const ctxLine = el("p", "tl-context-line");
    ctxInner.appendChild(ctxLine);
    ctxInner.appendChild(el("span", "tl-context-note", "首辅以本站帝王首辅表收录为准。"));
    ctx.appendChild(ctxInner);
    app.appendChild(ctx);
    const syncCtxHeight = () => {
      document.documentElement.style.setProperty("--tl-ctx-h", ctx.offsetHeight + "px");
    };
    syncCtxHeight();
    if ("ResizeObserver" in window) {
      new ResizeObserver(syncCtxHeight).observe(ctx);
    } else {
      window.addEventListener("resize", syncCtxHeight);
    }

    // 首辅分段以离任年为区间末（不含），故 1644 年无覆盖；皇帝按闭区间、同年起始最早者
    function contextFor(ev) {
      const y = Number(ev.year);
      const lords = data.relations.emperors
        .filter((p) => p.from <= y && y <= p.to)
        .sort((a, b) => a.from - b.from);
      // 年号唯一命中 reign 者优先（1457 天顺元年→英宗）；零或多命中仍取 from 最早
      const eraHits = lords.filter((p) => p.era && ev.reign.includes(p.era));
      const lord = eraHits.length === 1 ? eraHits[0] : lords[0];
      let chief = "内阁未设";
      if (y >= 1402) {
        const covers = [];
        data.relations.chiefs.forEach((p) => {
          p.segments.forEach((s) => {
            if (s[0] <= y && y < s[1]) covers.push([s[0], p.name]);
          });
        });
        covers.sort((a, b) => a[0] - b[0]);
        chief = covers.length ? covers[0][1] : "—";
      }
      return ev.reign + " · 在位：" + (lords.length ? lord.name : "—") + " · 首辅：" + chief;
    }
    function setContext(ev) {
      ctxLine.textContent = contextFor(ev);
    }

    const wrap = el("div", "container tl-wrap");
    // 版图与时间线列表相互独立：版图初始化失败只移除自身，不拖垮列表渲染。
    let territoryLink = null;
    try {
      const territory = renderTerritory();
      if (territory) {
        wrap.appendChild(territory);
        territoryLink = territory.territoryLink || null;
      }
    } catch (err) {
      wrap.querySelectorAll(".tm-section").forEach((node) => node.remove());
      console.warn("版图板块初始化失败，已移除；时间线照常渲染。", err);
    }

    const strip = el("div", "tl-progress");
    const label = el("p", "tl-progress-label");
    const bar = el("div", "tl-bar");
    const fill = el("span", "tl-bar-fill");
    bar.appendChild(fill);
    strip.append(label, bar);
    wrap.appendChild(strip);

    const rows = new Map();

    function refreshProgress() {
      const read = readIds();
      label.textContent =
        tl.progressLabel + " " + read.length + " / " + tl.events.length;
      fill.style.width = (read.length / tl.events.length) * 100 + "%";
      rows.forEach((row, id) => {
        const isRead = read.includes(id);
        row.classList.toggle("is-read", isRead);
        const badge = row.querySelector(".tl-read");
        badge.hidden = !isRead;
      });
    }

    tl.eras.forEach((era) => {
      const events = tl.events.filter((e) => e.era === era.id);
      if (!events.length) return;

      const group = el("section", "tl-era");
      const head = el("div", "tl-era-head");
      head.appendChild(el("h2", "tl-era-name", era.name));
      head.appendChild(el("span", "tl-era-span", era.span));
      group.appendChild(head);

      const list = el("div", "tl-list");
      events.forEach((ev) => {
        const article = el("article", "tl-event");
        article.dataset.id = ev.id;

        const row = el("button", "tl-row");
        row.type = "button";
        row.setAttribute("aria-expanded", "false");
        row.appendChild(el("span", "tl-year", ev.year));
        row.appendChild(el("span", "tl-node"));
        const body = el("span", "tl-row-body");
        body.appendChild(el("span", "tl-reign", ev.reign));
        body.appendChild(el("span", "tl-title", ev.title));
        body.appendChild(el("span", "tl-summary", ev.summary));
        row.appendChild(body);
        const tail = el("span", "tl-row-tail");
        const badge = el("span", "tl-read", tl.readBadge);
        badge.hidden = true;
        tail.appendChild(badge);
        tail.appendChild(el("span", "tl-chev"));
        row.appendChild(tail);

        const detail = el("div", "tl-detail");
        detail.hidden = true;
        ev.detail.forEach((p) => detail.appendChild(el("p", "tl-detail-p", p)));
        if (ev.sourceId) {
          const source = el("a", "topic-next", "查看引文、出处与版本限制");
          source.href = "search.html?source=" + encodeURIComponent(ev.sourceId);
          detail.appendChild(source);
        }
        if (ev.id === "e1581") detail.appendChild(buildTopicPath("timeline.html?event=e1581"));
        const tags = el("div", "tl-tags");
        ev.tags.forEach((t) => tags.appendChild(el("span", "tl-tag", t)));
        detail.appendChild(tags);

        row.addEventListener("click", () => {
          const open = detail.hidden;
          detail.hidden = !open;
          row.setAttribute("aria-expanded", open ? "true" : "false");
          article.classList.toggle("is-open", open);
          setContext(ev);
          if (open) {
            markRead(ev.id);
            refreshProgress();
            if (territoryLink) territoryLink.followEvent(Number(ev.year));
          }
        });

        article.append(row, detail);
        list.appendChild(article);
        rows.set(ev.id, article);
      });
      group.appendChild(list);
      wrap.appendChild(group);
    });

    app.appendChild(wrap);
    refreshProgress();

    function applyHighlight(state) {
      rows.forEach((node, id) => {
        const ev = tl.events.find((e) => e.id === id);
        const y = Number(ev.year);
        const inRange = !!state && state.range[0] <= y && y <= state.range[1];
        node.classList.toggle("tl-linked", inRange);
        node.classList.toggle("tl-dimmed", !!state && !inRange);
      });
    }
    if (territoryLink) territoryLink.onManual = applyHighlight;

    const evNodes = tl.events.map((ev) => ({ ev, node: rows.get(ev.id) }));
    function pickCurrent() {
      // 页底时末条永远到不了顶线，触底即视为当前
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) {
        setContext(evNodes[evNodes.length - 1].ev);
        return;
      }
      const ref = ctx.getBoundingClientRect().bottom;
      let best = evNodes[0];
      let bestDist = Infinity;
      evNodes.forEach((item) => {
        const d = Math.abs(item.node.getBoundingClientRect().top - ref);
        if (d < bestDist) {
          bestDist = d;
          best = item;
        }
      });
      setContext(best.ev);
    }
    let ctxTick = false;
    let ctxLock = false;
    window.addEventListener(
      "scroll",
      () => {
        if (ctxTick || ctxLock) return;
        ctxTick = true;
        requestAnimationFrame(() => {
          ctxTick = false;
          pickCurrent();
        });
      },
      { passive: true }
    );
    setContext(tl.events[0]);

    const deepId = new URLSearchParams(location.search).get("event");
    const deepEvent = deepId && rows.get(deepId);
    if (deepEvent) {
      if (deepEvent.querySelector(".tl-detail").hidden) {
        deepEvent.querySelector(".tl-row").click();
      }
      deepEvent.classList.add("is-deep-hit");
      ctxLock = true;
      // scrollIntoView 的 scroll-margin 在本布局有偏差，手动对齐到信息条下沿
      const navH = document.querySelector(".site-nav").offsetHeight;
      const docTop = deepEvent.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: Math.max(0, docTop - navH - ctx.offsetHeight - 8), behavior: "instant" });
      setTimeout(() => {
        ctxLock = false;
      }, 350);
      setContext(tl.events.find((ev) => ev.id === deepId));
    }

    window.addEventListener("storage", (e) => {
      if (e.key === null || e.key === PROGRESS_KEY) refreshProgress();
    });
  }

  /* ---------- 决策模式 ---------- */

  function decisionState() {
    const p = loadProgress();
    const d = isPlainObj(p.decisions) ? p.decisions : {};
    const saved = isPlainObj(d.picks) ? d.picks : {};
    const picks = {};
    data.decisions.forEach((sc) => {
      const pick = saved[sc.id];
      if (sc.choices.some((choice) => choice.key === pick)) picks[sc.id] = pick;
    });
    const rawDone = Array.isArray(d.done) ? d.done : [];
    const done = [...new Set(rawDone.filter((id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(picks, id)))];
    return {
      done,
      picks,
    };
  }

  function renderDecisions() {
    const ui = data.decisionLabels;
    const scenarios = data.decisions;
    app.appendChild(renderPageHead(currentModule.title, currentModule.tagline));

    const wrap = el("div", "container dc-wrap");
    const strip = el("div", "dc-progress");
    const label = el("p", "dc-progress-label");
    label.appendChild(el("span", "dc-progress-text", ui.progressLabel));
    const count = el("span", "dc-count");
    label.appendChild(count);
    const bar = el("div", "dc-bar");
    const fill = el("span", "dc-bar-fill");
    bar.appendChild(fill);
    strip.append(label, bar);
    wrap.appendChild(strip);

    const note = el("p", "dc-complete-note", ui.completeNote);
    note.hidden = true;
    wrap.appendChild(note);

    const nodes = new Map();

    function applyState(sc, node) {
      const pick = decisionState().picks[sc.id];
      const choice = sc.choices.find((c) => c.key === pick);
      const hint = node.querySelector(".dc-lock-hint");
      const result = node.querySelector(".dc-result");
      node.classList.toggle("is-done", !!choice);
      node.querySelector(".dc-seal").hidden = !choice;
      hint.textContent = choice ? ui.lockedHint : ui.lockHint;
      node.querySelectorAll(".dc-choice").forEach((btn) => {
        const key = btn.dataset.key;
        btn.disabled = false;
        btn.classList.toggle("is-picked", !!choice && choice.key === key);
        btn.classList.toggle("is-dim", !!choice && choice.key !== key);
        btn.setAttribute("aria-pressed", choice && choice.key === key ? "true" : "false");
      });
      if (choice) {
        result.querySelector(".dc-consequence-p").textContent = choice.consequence;
        result.querySelector(".dc-history-p").textContent = choice.history;
        result.hidden = false;
      } else {
        result.hidden = true;
      }
    }

    function refreshStrip() {
      const done = decisionState().done;
      count.textContent = done.length + " / " + scenarios.length;
      fill.style.width = (done.length / scenarios.length) * 100 + "%";
      note.hidden = done.length < scenarios.length;
    }

    scenarios.forEach((sc) => {
      const article = el("article", "dc-scenario");
      article.id = sc.id;
      article.dataset.id = sc.id;

      const head = el("div", "dc-head");
      head.appendChild(el("span", "dc-num", sc.num));
      const headMain = el("div", "dc-head-main");
      headMain.appendChild(el("p", "dc-meta", sc.year + " · " + sc.reign));
      headMain.appendChild(el("h2", "dc-title", sc.title));
      head.appendChild(headMain);
      const seal = el("span", "dc-seal", ui.doneBadge);
      seal.hidden = true;
      head.appendChild(seal);
      article.appendChild(head);

      const role = el("p", "dc-role");
      role.appendChild(el("span", "dc-role-label", ui.roleLabel));
      role.appendChild(el("span", "dc-role-name", sc.role));
      role.appendChild(el("span", "dc-role-note", sc.roleNote));
      article.appendChild(role);

      const bg = el("div", "dc-bg");
      sc.background.forEach((s) => bg.appendChild(el("p", "dc-bg-p", s)));
      article.appendChild(bg);

      article.appendChild(el("p", "dc-lock-hint", ui.lockHint));

      const choices = el("div", "dc-choices");
      choices.setAttribute("role", "group");
      choices.setAttribute("aria-label", sc.title);
      sc.choices.forEach((c) => {
        const btn = el("button", "dc-choice");
        btn.type = "button";
        btn.dataset.key = c.key;
        btn.setAttribute("aria-pressed", "false");
        btn.appendChild(el("span", "dc-key", c.key));
        btn.appendChild(el("span", "dc-choice-label", c.label));
        btn.addEventListener("click", () => {
          const saved = updateProgress((p) => {
            p.decisions = isPlainObj(p.decisions) ? p.decisions : {};
            p.decisions.done = Array.isArray(p.decisions.done) ? p.decisions.done : [];
            if (!p.decisions.done.includes(sc.id)) p.decisions.done.push(sc.id);
            p.decisions.picks = isPlainObj(p.decisions.picks) ? p.decisions.picks : {};
            p.decisions.picks[sc.id] = c.key;
          });
          if (!saved) {
            article.querySelector(".dc-lock-hint").textContent = STORAGE_WRITE_ERR;
            return;
          }
          recordThreadEvidence("decision:" + sc.id);
          applyState(sc, article);
          refreshStrip();
          const result = article.querySelector(".dc-result");
          result.scrollIntoView({
            behavior: reducedMotion.matches ? "auto" : "smooth",
            block: "nearest",
          });
        });
        choices.appendChild(btn);
      });
      article.appendChild(choices);

      const result = el("div", "dc-result");
      result.hidden = true;
      result.setAttribute("aria-live", "polite");
      const cons = el("div", "dc-block dc-consequence");
      cons.appendChild(el("h3", "dc-block-title", ui.consequenceLabel));
      cons.appendChild(el("p", "dc-consequence-p"));
      const hist = el("div", "dc-block dc-history");
      hist.appendChild(el("h3", "dc-block-title", ui.historyLabel));
      hist.appendChild(el("p", "dc-history-p"));
      result.append(cons, hist);
      article.appendChild(result);

      wrap.appendChild(article);
      nodes.set(sc.id, article);
      applyState(sc, article);
    });

    const entry = el("div", "ql-entry");
    entry.appendChild(el("p", "ql-entry-text", data.qinliUI.entryText));
    const entryLink = el("a", "ql-entry-link", data.qinliUI.entryLink);
    entryLink.href = "qinli.html";
    entryLink.target = "_blank";
    entryLink.rel = "noopener";
    entry.appendChild(entryLink);
    wrap.appendChild(entry);

    app.appendChild(wrap);
    refreshStrip();

    const hashId = typeof location !== "undefined" && typeof location.hash === "string" ? location.hash.replace(/^#/, "") : "";
    const hashTarget = hashId && nodes.get(hashId);
    if (hashTarget) {
      requestAnimationFrame(() => hashTarget.scrollIntoView({ block: "start", behavior: "auto" }));
    }

    window.addEventListener("storage", (e) => {
      if (e.key !== null && e.key !== PROGRESS_KEY) return;
      scenarios.forEach((sc) => applyState(sc, nodes.get(sc.id)));
      refreshStrip();
    });
  }

  /* ---------- 亲历 · 长剧本（独立页） ---------- */

  function renderQinli() {
    const qu = data.qinliUI;
    const stories = data.qinli;
    const storyParam = new URLSearchParams(location.search).get("story");
    if (storyParam) {
      location.replace("qinli-play.html?story=" + encodeURIComponent(storyParam));
      return;
    }
    app.appendChild(renderPageHead(qu.sectionTitle, qu.sectionHint));
    const wrap = el("div", "container ql-wrap");
    const codex = el("div", "ql-codex");
    const codexCount = el("span", "ql-codex-count");
    const codexGuide = el("span", "ql-codex-guide", qu.codexGuide);
    codex.append(codexCount, codexGuide);
    wrap.appendChild(codex);
    const cards = el("div", "ql-cards");
    const cardNodes = new Map();
    const codexRows = new Map();
    function qinliState() {
      const p = loadProgress();
      const q = p.qinli && typeof p.qinli === "object" ? p.qinli : {};
      return {
        done: Array.isArray(q.done) ? q.done : [],
        current: q.current && typeof q.current === "object" ? q.current : null,
      };
    }
    function paintCards() {
      const st = qinliState();
      stories.forEach((s) => {
        const node = cardNodes.get(s.id);
        if (!node) return;
        const done = st.done.includes(s.id);
        node.classList.toggle("is-done", done);
        node.querySelector(".ql-done").hidden = !done;
        if (s.playable) {
          node.querySelector(".ql-play-btn").textContent =
            st.current && st.current.storyId === s.id ? qu.resume : qu.play;
        }
      });
      paintCodex();
    }
    function paintCodex() {
      const map = qinliEndingsMap();
      const got = collectedEndingCount();
      codexCount.textContent = qu.codexTitle + " " + got + " / " + totalEndingCount();
      codexGuide.hidden = got > 0;
      const st = qinliState();
      stories.forEach((s) => {
        const r = codexRows.get(s.id);
        if (!r) return;
        const arr = Array.isArray(map[s.id]) ? map[s.id] : [];
        const lit = (s.endings || []).filter((e) => arr.includes(e.id)).length;
        r.label.textContent = qu.endingsLabel + " " + lit + "/" + (s.endings || []).length;
        r.cells.forEach(({ node, ending }) => {
          const isLit = arr.includes(ending.id);
          node.classList.toggle("is-lit", isLit);
          node.textContent = isLit ? ending.title : qu.unknownCell;
        });
        r.oldNote.hidden = !(st.done.includes(s.id) && lit === 0);
      });
    }
    stories.forEach((s) => {
      const card = el("a", "ql-card" + (s.playable ? "" : " is-locked"));
      card.href = "qinli-play.html?story=" + s.id;
      if (s.cover) {
        const cover = el("img", "ql-cover");
        cover.alt = s.title + "封面";
        cover.loading = "lazy";
        cover.decoding = "async";
        cover.addEventListener("error", () => cover.remove());
        cover.src = s.cover;
        card.appendChild(cover);
      }
      card.appendChild(el("span", "ql-year", String(s.year)));
      card.appendChild(el("h3", "ql-title", s.title));
      card.appendChild(el("p", "ql-role", s.role));
      const theme = el("p", "ql-theme", s.theme);
      if (!s.playable) theme.hidden = true;
      card.appendChild(theme);
      const done = el("span", "ql-done", qu.doneBadge);
      done.hidden = true;
      card.appendChild(done);
      const row = el("div", "ql-codex-row");
      const label = el("span", "ql-codex-label");
      row.appendChild(label);
      const cells = (s.endings || []).map((e) => {
        const cell = el("span", "ql-end-cell");
        cell.addEventListener("click", (evt) => {
          if (cell.classList.contains("is-lit")) return;
          evt.preventDefault();
          evt.stopPropagation();
          cell.textContent = qu.notReachedHint;
          setTimeout(() => {
            if (!cell.classList.contains("is-lit")) cell.textContent = qu.unknownCell;
          }, 1200);
        });
        row.appendChild(cell);
        return { node: cell, ending: e };
      });
      const oldNote = el("span", "ql-codex-old", qu.oldSaveNote);
      oldNote.hidden = true;
      row.appendChild(oldNote);
      card.appendChild(row);
      codexRows.set(s.id, { label, cells, oldNote });
      card.appendChild(el("span", "ql-play-btn", s.playable ? qu.play : qu.comingSoon));
      cards.appendChild(card);
      cardNodes.set(s.id, card);
    });
    wrap.appendChild(cards);
    app.appendChild(wrap);
    paintCards();
    window.addEventListener("storage", (e) => {
      if (e.key !== null && e.key !== PROGRESS_KEY) return;
      paintCards();
    });
  }

  /* ---------- 亲历 · 独立播放页（无全站顶栏） ---------- */

  function renderQinliPlay() {
    const qu = data.qinliUI;
    const stories = data.qinli;
    const storyParam = new URLSearchParams(location.search).get("story");
    const story = stories.find((s) => s.playable && s.id === storyParam);
    if (!story) {
      location.replace("qinli.html");
      return;
    }
    const bar = el("div", "qp-bar");
    const back = el("a", "qp-back", "← 亲历");
    back.href = "qinli.html";
    bar.appendChild(back);
    const ident = el("div", "qp-ident");
    ident.appendChild(el("span", "qp-title", story.title));
    ident.appendChild(el("span", "qp-meta", story.year + " · " + story.role));
    bar.appendChild(ident);
    app.appendChild(bar);
    const wrap = el("div", "container ql-wrap");
    const clampStat = (v) => Math.max(0, Math.min(100, v));
    const signed = (v) => (v > 0 ? "+" + v : String(v));
    const ml = (k) => (run && run.story.meterLabels && run.story.meterLabels[k]) || qu[k];

    function judgeEnding() {
      const p = run.prestige;
      const m = run.morale;
      if (run.story.id === "q1402") return p >= 75 ? "martyr" : m >= 70 ? "exile" : "new";
      if (run.story.id === "q1380") return p <= 25 || (run.sixC && p < 40) ? "purge" : m >= 75 ? "qingming" : "survive";
      if (run.story.id === "q1548") return m >= 75 ? "wanren" : p >= 75 ? "yupai" : "chenmo";
      if (run.story.id === "q1581") return m <= 25 ? "minren" : m >= 75 ? "qingtian" : p >= 75 ? "nengli" : "pingchang";
      if (run.story.id === "q1644") return p >= 70 ? "nandu" : m >= 70 ? "xingcun" : "wuming";
      return p >= 75 && m >= 75 ? "hero" : "plain";
    }

    function qinliState() {
      const p = loadProgress();
      const q = isPlainObj(p.qinli) ? p.qinli : {};
      return {
        done: Array.isArray(q.done) ? q.done : [],
        current: isPlainObj(q.current) ? q.current : null,
      };
    }

    function saveCurrent(cur) {
      updateProgress((p) => {
        p.qinli = isPlainObj(p.qinli) ? p.qinli : {};
        p.qinli.done = Array.isArray(p.qinli.done) ? p.qinli.done : [];
        p.qinli.current = cur;
      });
    }

    function finishStory(id) {
      updateProgress((p) => {
        p.qinli = isPlainObj(p.qinli) ? p.qinli : {};
        p.qinli.done = Array.isArray(p.qinli.done) ? p.qinli.done : [];
        if (!p.qinli.done.includes(id)) p.qinli.done.push(id);
        p.qinli.current = null;
      });
      recordThreadEvidence("story:" + id);
    }

    const cardNodes = new Map();
    const play = el("div", "ql-play");
    play.hidden = true;
    let run = null;

    const stats = el("div", "ql-stats");
    const statRows = {};
    ["prestige", "morale"].forEach((k) => {
      const row = el("div", "ql-stat-row");
      const lab = el("span", "ql-stat-label", qu[k]);
      row.appendChild(lab);
      const bar = el("div", "ql-bar");
      const fill = el("span", "ql-bar-fill");
      bar.appendChild(fill);
      row.appendChild(bar);
      const val = el("span", "ql-stat-val", "50");
      row.appendChild(val);
      stats.appendChild(row);
      statRows[k] = { fill, val, lab };
    });
    play.appendChild(stats);
    const headBox = el("div", "ql-head-box");
    play.appendChild(headBox);
    const stage = el("div", "ql-stage");
    play.appendChild(stage);

    function paintStats() {
      ["prestige", "morale"].forEach((k) => {
        statRows[k].fill.style.width = run[k] + "%";
        statRows[k].val.textContent = String(run[k]);
      });
    }

    function paintCards() {
      const st = qinliState();
      stories.forEach((s) => {
        const node = cardNodes.get(s.id);
        if (!node) return;
        const done = st.done.includes(s.id);
        node.classList.toggle("is-done", done);
        node.querySelector(".ql-done").hidden = !done;
        if (s.playable) {
          node.querySelector(".ql-play-btn").textContent =
            st.current && st.current.storyId === s.id ? qu.resume : qu.play;
        }
      });
    }

    function storyHead(s) {
      const head = el("div", "ql-story-head");
      head.appendChild(el("h3", "ql-story-title", s.title));
      const role = el("p", "ql-story-role");
      role.appendChild(el("span", "ql-mini-label", qu.roleLabel));
      role.appendChild(el("span", "ql-story-role-text", s.roleText));
      head.appendChild(role);
      const opening = el("p", "ql-story-opening");
      opening.appendChild(el("span", "ql-mini-label", qu.openingLabel));
      opening.appendChild(el("span", "ql-story-opening-text", s.opening));
      head.appendChild(opening);
      head.appendChild(el("p", "content-note", qu.mechanismNote));
      if (s.id === "q1581") head.appendChild(buildTopicPath("qinli-play.html?story=q1581"));
      return head;
    }

    function showEnding(eid) {
      const e = run.story.endings.find((x) => x.id === eid);
      recordEnding(run.story.id, eid);
      stage.replaceChildren();
      const box = el("div", "ql-ending");
      box.appendChild(el("h4", "ql-ending-title", e.title));
      box.appendChild(el("p", "ql-ending-text", e.text));
      const cl = el("div", "ql-closure");
      cl.appendChild(el("h5", "ql-block-title", qu.closure));
      cl.appendChild(el("p", "ql-closure-p", e.closure));
      box.appendChild(cl);
      const review = el("div", "ql-closure");
      review.appendChild(el("h5", "ql-block-title", qu.mechanismTitle));
      review.appendChild(el("p", "ql-closure-p", run.story.review));
      review.appendChild(el("p", "content-note", qu.mechanismNote));
      box.appendChild(review);
      const btns = el("div", "ql-ending-btns");
      const again = el("button", "cta-button ql-again", qu.restart);
      again.type = "button";
      again.addEventListener("click", () => {
        run = { story: run.story, index: 0, prestige: 50, morale: 50, sixC: false };
        saveCurrent({ storyId: run.story.id, sceneIndex: 0, prestige: 50, morale: 50 });
        paintStats();
        paintScene();
        paintCards();
        play.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
      });
      btns.appendChild(again);
      const chatLink = run.story.chatLink || { label: qu.toChat, href: "chat.html?figure=yuqian" };
      const toChat = el("a", "cta-button cta-gold ql-tochat", chatLink.label);
      toChat.href = chatLink.href;
      btns.appendChild(toChat);
      run.story.followups.forEach((followup) => {
        const link = el("a", "cta-button cta-gold", followup.label);
        link.href = followup.href;
        btns.appendChild(link);
      });
      box.appendChild(btns);
      stage.appendChild(box);
      box.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "nearest" });
    }

    function pick(sc, c, box, btn) {
      if (box.dataset.locked) return;
      box.dataset.locked = "1";
      box.querySelectorAll(".ql-choice").forEach((b) => {
        b.disabled = true;
        b.classList.toggle("is-picked", b === btn);
        b.classList.toggle("is-dim", b !== btn);
      });
      const result = box.querySelector(".ql-result");
      result.hidden = false;
      result.querySelector(".ql-cons-p").textContent = c.consequence;
      result.querySelector(".ql-hist-p").textContent = c.history;
      const delta = result.querySelector(".ql-delta");
      const next = result.querySelector(".ql-next");
      if (c.effect) {
        run.prestige = clampStat(run.prestige + c.effect.prestige);
        run.morale = clampStat(run.morale + c.effect.morale);
      }
      if (sc.n === 6 && c.key === "C") run.sixC = true;
      if (c.ending) {
        delta.hidden = true;
        next.hidden = true;
        paintStats();
        finishStory(run.story.id);
        paintCards();
        showEnding(c.ending);
        return;
      }
      if (c.judge) {
        delta.hidden = false;
        delta.textContent =
          ml("prestige") + " " + signed(c.effect ? c.effect.prestige : 0) + "，" + ml("morale") + " " + signed(c.effect ? c.effect.morale : 0);
        next.hidden = true;
        paintStats();
        finishStory(run.story.id);
        paintCards();
        showEnding(judgeEnding());
        return;
      }
      delta.hidden = false;
      delta.textContent =
        ml("prestige") + " " + signed(c.effect.prestige) + "，" + ml("morale") + " " + signed(c.effect.morale);
      paintStats();
      saveCurrent({
        storyId: run.story.id,
        sceneIndex: run.index + 1,
        prestige: run.prestige,
        morale: run.morale,
        sixC: run.sixC ? true : undefined,
      });
      const last = run.index >= run.story.scenes.length - 1;
      next.hidden = false;
      next.textContent = last ? qu.finish : qu.next;
      next.onclick = () => {
        if (last) {
          const eid = judgeEnding();
          finishStory(run.story.id);
          paintCards();
          showEnding(eid);
        } else {
          run.index += 1;
          paintScene();
          stage.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
        }
      };
      result.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "nearest" });
    }

    function paintScene() {
      stage.replaceChildren();
      const sc = run.story.scenes[run.index];
      const box = el("div", "ql-scene");
      box.appendChild(el("h4", "ql-scene-label", sc.label));
      box.appendChild(el("p", "ql-bg", sc.background));
      const choices = el("div", "ql-choices");
      sc.choices.forEach((c) => {
        const btn = el("button", "ql-choice");
        btn.type = "button";
        btn.appendChild(el("span", "ql-key", c.key));
        btn.appendChild(el("span", "ql-choice-text", c.text));
        btn.addEventListener("click", () => pick(sc, c, box, btn));
        choices.appendChild(btn);
      });
      box.appendChild(choices);
      const result = el("div", "ql-result");
      result.hidden = true;
      result.setAttribute("aria-live", "polite");
      const cons = el("div", "ql-block");
      cons.appendChild(el("h5", "ql-block-title", qu.consequence));
      cons.appendChild(el("p", "ql-cons-p"));
      const hist = el("div", "ql-block");
      hist.appendChild(el("h5", "ql-block-title", qu.history));
      hist.appendChild(el("p", "ql-hist-p"));
      const delta = el("p", "ql-delta");
      delta.hidden = true;
      const next = el("button", "cta-button ql-next", qu.next);
      next.type = "button";
      next.hidden = true;
      result.append(cons, hist, delta, next);
      box.appendChild(result);
      stage.appendChild(box);
    }

    function enter(s, scroll) {
      markLastRead("qinli", s.id);
      const st = qinliState();
      let awaitingJudge = false;
      if (st.current && st.current.storyId === s.id) {
        // 存档越界＝最后一场已选完待判结局：直接落结局，防刷新重复加分
        const rawIdx = st.current.sceneIndex;
        const validIdx = Number.isInteger(rawIdx) && rawIdx >= 0 ? rawIdx : 0;
        awaitingJudge = validIdx >= s.scenes.length;
        run = {
          story: s,
          index: Math.min(validIdx, s.scenes.length - 1),
          prestige: clampStat(typeof st.current.prestige === "number" ? st.current.prestige : 50),
          morale: clampStat(typeof st.current.morale === "number" ? st.current.morale : 50),
          sixC: !!st.current.sixC,
        };
      } else {
        run = { story: s, index: 0, prestige: 50, morale: 50, sixC: false };
        saveCurrent({ storyId: s.id, sceneIndex: 0, prestige: 50, morale: 50 });
      }
      play.hidden = false;
      headBox.replaceChildren(storyHead(s));
      ["prestige", "morale"].forEach((k) => {
        statRows[k].lab.textContent = ml(k);
      });
      paintStats();
      if (awaitingJudge) {
        finishStory(s.id);
        paintCards();
        showEnding(judgeEnding());
      } else {
        paintScene();
        paintCards();
      }
      if (scroll !== false) {
        play.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
      }
    }

    wrap.appendChild(play);
    app.appendChild(wrap);
    enter(story, false);

    window.addEventListener("storage", (e) => {
      if (e.key !== null && e.key !== PROGRESS_KEY) return;
      paintCards();
    });
  }  /* ---------- 卡片墙 ---------- */

  function renderCards() {
    const ui = data.cardsLabels;
    app.appendChild(renderPageHead(currentModule.title, currentModule.tagline));
    const seen = loadProgress();
    if (!(isPlainObj(seen.cards) && seen.cards.opened)) {
      updateProgress((p) => {
        p.cards = Object.assign({}, isPlainObj(p.cards) ? p.cards : {}, { opened: true });
      });
    }

    const validCardIds = new Set(data.cards.map((c) => c.id));
    function recordViewedCard(id) {
      if (typeof id !== "string" || !validCardIds.has(id)) return;
      updateProgress((p) => {
        const cur = isPlainObj(p.cards) ? p.cards : {};
        const viewed = Array.isArray(cur.viewed)
          ? [...new Set(cur.viewed.filter((v) => typeof v === "string" && validCardIds.has(v)))]
          : [];
        if (!viewed.includes(id)) viewed.push(id);
        p.cards = Object.assign({}, cur, { opened: true, viewed });
      });
    }

    const wrap = el("div", "container cw-wrap");
    const banner = el("section", "cw-chapter-banner");
    const bannerMain = el("a", "cw-banner-main");
    bannerMain.href = "chapter.html";
    bannerMain.target = "_blank";
    bannerMain.rel = "noopener";
    const bannerCopy = el("div", "cw-banner-copy");
    bannerCopy.appendChild(el("span", "cw-banner-eyebrow", data.chapterUI.bannerEyebrow));
    bannerCopy.appendChild(el("h2", "cw-banner-title", data.chapterUI.bannerTitle));
    bannerCopy.appendChild(el("p", "cw-banner-desc", data.chapterUI.bannerDesc));
    bannerMain.appendChild(bannerCopy);
    bannerMain.appendChild(el("span", "cw-banner-btn", data.chapterUI.bannerBtn));
    banner.appendChild(bannerMain);
    const bannerLinks = el("div", "cw-banner-links");
    const chapterLinks = [data.chapterUI.secondLink, data.chapterUI.thirdLink, data.chapterUI.fourthLink, data.chapterUI.fifthLink, data.chapterUI.sixthLink, data.chapterUI.seventhLink, data.chapterUI.finaleLink];
    data.chapters.slice(1).forEach((c, i) => {
      const link = el("a", "cw-banner-second", chapterLinks[i]);
      link.href = "chapter.html?ch=" + c.id;
      link.target = "_blank";
      link.rel = "noopener";
      bannerLinks.appendChild(link);
    });
    banner.appendChild(bannerLinks);
    wrap.appendChild(banner);
    const reveal = [];
    const groups = [
      { kind: "person", title: ui.peopleTitle, hint: ui.peopleHint },
      { kind: "institution", title: ui.institutionTitle, hint: ui.institutionHint },
    ];

    groups.forEach((g) => {
      const list = data.cards.filter((c) => c.kind === g.kind);
      const section = el("section", "cw-group");
      const head = el("div", "section-head");
      head.appendChild(el("h2", "section-title", g.title));
      head.appendChild(el("p", "section-hint", g.hint));
      section.appendChild(head);

      const grid = el(
        "div",
        "cw-grid " + (g.kind === "person" ? "cw-people" : "cw-institutions")
      );
      list.forEach((c, i) => {
        const card = el(
          "article",
          "cw-card " + (g.kind === "person" ? "cw-person" : "cw-inst")
        );
        card.id = "card-" + c.id;
        card.dataset.card = c.id;
        card.style.setProperty("--d", (i % 3) * 70 + "ms");
        card.addEventListener("click", () => {
          recordViewedCard(c.id);
          markLastRead("card", c.id);
          recordThreadEvidence("card:" + c.id);
        });
        card.addEventListener("focusin", (e) => {
          if (!e.target || typeof e.target.matches !== "function" || !e.target.matches(":focus-visible")) return;
          recordViewedCard(c.id);
          markLastRead("card", c.id);
          recordThreadEvidence("card:" + c.id);
        });

        if (g.kind === "person") {
          const photo = el("figure", "cw-photo");
          const img = el("img");
          img.src = c.img;
          img.alt = c.mode === "backdrop" ? c.note : c.name + "画像";
          img.loading = "lazy";
          img.decoding = "async";
          photo.appendChild(img);
          if (c.note) photo.appendChild(el("figcaption", "cw-note", c.note));
          card.appendChild(photo);
        }

        const body = el("div", "cw-body");
        const inst = g.kind === "institution";
        const rail = inst ? el("div", "cw-inst-rail") : null;
        const main = inst ? el("div", "cw-inst-main") : null;
        const side = inst ? el("div", "cw-inst-side") : null;
        const headRow = el("div", "cw-head");
        headRow.appendChild(el("h3", "cw-name", c.name));
        if (c.role) headRow.appendChild(el("span", "cw-role", c.role));
        if (c.era) headRow.appendChild(el("span", "cw-era", c.era));
        const sub = c.sub ? el("p", "cw-sub", c.sub) : null;
        const position = el("p", "cw-position", c.position);
        let cbdb = null;
        if (c.cbdbUrl) {
          cbdb = el("a", "topic-next cbdb-link", "CBDB 人物条目 ↗");
          cbdb.href = c.cbdbUrl;
          cbdb.target = "_blank";
          cbdb.rel = "noopener";
        }

        const facts = el("div", "cw-facts");
        facts.appendChild(el("p", "cw-facts-label", ui.factsLabel));
        const ul = el("ul", "cw-fact-list");
        c.facts.forEach((f) => ul.appendChild(el("li", "cw-fact", f)));
        facts.appendChild(ul);

        let paper = null;
        if (c.quote) {
          paper = el("div", "cw-paper");
          const mid = el("div", "cw-paper-mid");
          const inner = el("div", "cw-paper-in");
          const fish = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          fish.setAttribute("viewBox", "0 0 30 13");
          fish.setAttribute("class", "cw-paper-fish");
          fish.setAttribute("aria-hidden", "true");
          const fishPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
          fishPath.setAttribute("d", "M1 1 L15 12 L29 1 L29 4.5 L15 13 L1 4.5 Z");
          fish.appendChild(fishPath);
          inner.appendChild(fish);
          inner.appendChild(el("p", "cw-paper-quote", "「" + c.quote + "」"));
          inner.appendChild(el("p", "cw-paper-from", "—— " + c.quoteFrom));
          inner.appendChild(el("p", "cw-paper-verification", c.quoteVerification));
          mid.appendChild(inner);
          paper.appendChild(mid);
        }

        const comment = el("div", "cw-comment");
        comment.appendChild(el("span", "cw-comment-label", ui.commentLabel));
        comment.appendChild(el("p", "cw-comment-p", c.comment));
        const permalink = el("a", "topic-next", "定位此卡 · 留作续读");
        permalink.href = "cards.html?card=" + c.id;
        let source = null;
        if (c.sourceId) {
          source = el("a", "topic-next", "查看引文、出处与版本限制");
          source.href = "search.html?source=" + encodeURIComponent(c.sourceId);
        }
        const topic = c.id === "i3" ? buildTopicPath("cards.html?card=i3") : null;

        if (inst) {
          rail.appendChild(el("span", "cw-glyph", c.glyph));
          rail.appendChild(headRow);
          if (sub) rail.appendChild(sub);
          main.appendChild(position);
          main.appendChild(facts);
          if (paper) side.appendChild(paper);
          side.appendChild(comment);
          side.appendChild(permalink);
          if (source) side.appendChild(source);
          if (cbdb) side.appendChild(cbdb);
          if (topic) side.appendChild(topic);
          body.appendChild(rail);
          body.appendChild(main);
          body.appendChild(side);
        } else {
          body.appendChild(headRow);
          if (sub) body.appendChild(sub);
          body.appendChild(position);
          if (cbdb) body.appendChild(cbdb);
          body.appendChild(facts);
          if (paper) body.appendChild(paper);
          body.appendChild(comment);
          body.appendChild(permalink);
          if (source) body.appendChild(source);
          if (topic) body.appendChild(topic);
        }

        card.appendChild(body);
        grid.appendChild(card);
        reveal.push(card);
      });
      section.appendChild(grid);
      wrap.appendChild(section);
    });

    wrap.appendChild(el("p", "cw-source", ui.sourceNote));
    app.appendChild(wrap);

    if (reducedMotion.matches || !("IntersectionObserver" in window)) {
      reveal.forEach((n) => n.classList.add("is-in"));
    } else {
      const io = new IntersectionObserver(
        (entries) => {
          entries.forEach((en) => {
            if (en.isIntersecting) {
              en.target.classList.add("is-in");
              io.unobserve(en.target);
            }
          });
        },
        { threshold: 0.12 }
      );
      reveal.forEach((n) => io.observe(n));
    }
    const wanted = new URLSearchParams(location.search).get("card");
    const hit = data.cards.some((c) => c.id === wanted) && reveal.find((n) => n.dataset.card === wanted);
    if (hit) {
      hit.classList.add("is-in", "is-deep-hit");
      recordViewedCard(wanted);
      markLastRead("card", wanted);
      recordThreadEvidence("card:" + wanted);
      hit.tabIndex = -1;
      requestAnimationFrame(() => {
        hit.scrollIntoView({ block: "start", behavior: "instant" });
        hit.focus({ preventScroll: true });
      });
    }
  }

  /* ---------- 小测 ---------- */

  function quizState() {
    const p = loadProgress();
    const q = isPlainObj(p.quiz) ? p.quiz : {};
    const rawPicks = Array.isArray(q.picks) ? q.picks : [];
    const picks = data.quiz.map((item, i) => {
      const v = rawPicks[i];
      return Number.isInteger(v) && v >= 0 && v < item.options.length ? v : undefined;
    });
    const submitted = Number.isInteger(q.score) && q.score >= 0 && q.score <= data.quiz.length;
    let dims = null;
    if (isPlainObj(q.dims)) {
      dims = {};
      ["timeline", "person", "institution"].forEach((d) => {
        const v = q.dims[d];
        if (isPlainObj(v) && Number.isInteger(v.hit) && v.hit >= 0 && Number.isInteger(v.total) && v.total >= 0 && v.hit <= v.total) {
          dims[d] = { hit: v.hit, total: v.total };
        }
      });
    }
    return {
      picks,
      submitted,
      score: submitted ? q.score : undefined,
      dims,
    };
  }

  function renderQuiz() {
    const ui = data.quizUI;
    app.appendChild(renderPageHead(currentModule.title, currentModule.tagline));

    const wrap = el("div", "container qz-wrap");
    const modeRow = el("div", "qz-modes");
    const modeBtns = {};
    [["formal", ui.modeFormal], ["practice", ui.modePractice], ["topic", "一条鞭法专题"]].forEach(([key, text]) => {
      const b = el("button", "qz-mode", text);
      b.type = "button";
      b.addEventListener("click", () => setMode(key));
      modeBtns[key] = b;
      modeRow.appendChild(b);
    });
    wrap.appendChild(modeRow);
    const stage = el("div", "qz-stage");
    wrap.appendChild(stage);
    app.appendChild(wrap);

    let formalRefresh = null;
    const modeRoots = {};

    function setMode(next) {
      Object.entries(modeBtns).forEach(([key, button]) => {
        button.classList.toggle("is-on", key === next);
        button.setAttribute("aria-pressed", String(key === next));
      });
      if (next === "wrong") {
        if (!modeRoots.wrong) {
          const root = el("div", "qz-wrong-root");
          modeRoots.wrong = root;
          stage.appendChild(root);
        }
        renderWrongRetest(modeRoots.wrong);
      } else if (!modeRoots[next]) {
        const root = el("div", "qz-" + next + "-root");
        modeRoots[next] = root;
        stage.appendChild(root);
        if (next === "formal") renderFormal(root);
        else if (next === "topic") {
          root.appendChild(buildTopicPath("quiz.html?topic=yitiaobian"));
          renderPractice(root, data.topicQuiz);
        } else renderPractice(root);
      }
      Object.entries(modeRoots).forEach(([key, root]) => { root.hidden = key !== next; });
      if (next === "formal" && formalRefresh) formalRefresh();
    }

    function appendReview(node, q) {
      if (q.source) node.appendChild(el("p", "qz-source-line", "依据材料 · " + q.source));
      const href = q.sourceId ? "search.html?source=" + encodeURIComponent(q.sourceId) : q.reviewHref;
      if (href && /^(search|timeline|cards)\.html\?/.test(href)) {
        const link = el("a", "pf-link qz-review-link", "回看依据材料");
        link.href = href;
        link.addEventListener("click", () => {
          if (q.sourceId) recordThreadEvidence("review:" + q.sourceId);
        });
        node.appendChild(link);
      }
    }

    function applyQuestion(q, node, pick, revealed) {
      const has = pick != null;
      const show = has && revealed;
      node.querySelectorAll(".qz-choice").forEach((btn) => {
        const i = Number(btn.dataset.i);
        const badge = btn.querySelector(".qz-badge");
        btn.disabled = show;
        btn.classList.toggle("is-picked", has && !revealed && i === pick);
        btn.classList.toggle("is-correct", show && i === pick && i === q.answer);
        btn.classList.toggle("is-wrong", show && i === pick && i !== q.answer);
        btn.classList.toggle("is-answer", show && i === q.answer && pick !== q.answer);
        btn.classList.toggle("is-mute", show && i !== pick && i !== q.answer);
        if (show && i === pick) {
          badge.textContent = i === q.answer ? ui.correctBadge : ui.wrongBadge;
          badge.hidden = false;
        } else if (show && i === q.answer) {
          badge.textContent = ui.answerLabel;
          badge.hidden = false;
        } else {
          badge.hidden = true;
        }
      });
      const explain = node.querySelector(".qz-explain");
      if (show) {
        explain.querySelector(".qz-answer-line").textContent =
          ui.answerLabel + " · " + "ABCD"[q.answer] + "　" + q.options[q.answer];
        explain.querySelector(".qz-explain-p").textContent = q.explain;
        explain.hidden = false;
      } else {
        explain.hidden = true;
      }
    }

    /* ---------- 正式小测：读写 progress.quiz，行为与版式保持原样 ---------- */

    function renderFormal(root) {
      const questions = data.quiz;
      const strip = el("div", "dc-progress");
      const label = el("p", "dc-progress-label");
      label.appendChild(el("span", "dc-progress-text", ui.progressLabel));
      const count = el("span", "dc-count");
      label.appendChild(count);
      const bar = el("div", "dc-bar");
      const fill = el("span", "dc-bar-fill");
      bar.appendChild(fill);
      strip.append(label, bar);
      root.appendChild(strip);

      const nodes = new Map();

      const submitWrap = el("div", "qz-submit");
      const submitBtn = el("button", "cta-button qz-submit-btn", ui.submit);
      submitBtn.type = "button";
      submitBtn.disabled = true;
      const submitHint = el("p", "qz-submit-hint", ui.submitHint);
      submitWrap.append(submitBtn, submitHint);

      let resultNode = null;

      function buildResult() {
        const st = quizState();
        const sec = el("section", "qz-result");
        sec.appendChild(el("h2", "section-title", ui.resultTitle));
        const score = el("p", "qz-score");
        score.appendChild(el("span", "qz-score-num", String(st.score)));
        score.appendChild(el("span", "qz-score-total", " / " + questions.length));
        sec.appendChild(score);
        const dims = el("div", "qz-dims");
        ["timeline", "person", "institution"].forEach((d) => {
          const v = (st.dims && st.dims[d]) || { hit: 0, total: 0 };
          const row = el("div", "qz-dim-row");
          row.appendChild(el("span", "qz-dim-name", data.dimLabels[d]));
          row.appendChild(el("span", "qz-dim-frac", v.hit + " / " + v.total));
          const b = el("div", "pf-bar");
          const f = el("span", "pf-bar-fill");
          b.appendChild(f);
          row.appendChild(b);
          row.appendChild(
            el("span", "qz-dim-pct", Math.round((v.hit / (v.total || 1)) * 100) + "%")
          );
          dims.appendChild(row);
          requestAnimationFrame(() => {
            f.style.width = (v.hit / (v.total || 1)) * 100 + "%";
          });
        });
        sec.appendChild(dims);
        sec.appendChild(el("p", "qz-submitted-note", ui.submittedNote));
        const wrongSec = el("div", "qz-wrong");
        wrongSec.appendChild(el("h3", "qz-wrong-title", ui.wrongTitle));
        const wrongList = questions.filter((q, i) => Number.isInteger(st.picks[i]) && st.picks[i] !== q.answer);
        if (!wrongList.length) {
          wrongSec.appendChild(el("p", "qz-wrong-empty", ui.wrongEmpty));
        } else {
          const list = el("div", "qz-wrong-list");
          wrongList.forEach((q) => {
            const i = questions.indexOf(q);
            const item = el("article", "qz-wrong-item");
            item.appendChild(el("h4", "qz-wrong-stem", q.stem));
            const yours = el("p", "qz-wrong-line");
            yours.appendChild(el("span", "qz-wrong-label", ui.yourAnswerLabel));
            yours.appendChild(el("span", "qz-wrong-value", "ABCD"[st.picks[i]] + "　" + q.options[st.picks[i]]));
            item.appendChild(yours);
            const right = el("p", "qz-wrong-line");
            right.appendChild(el("span", "qz-wrong-label", ui.answerLabel));
            right.appendChild(el("span", "qz-wrong-value", "ABCD"[q.answer] + "　" + q.options[q.answer]));
            item.appendChild(right);
            item.appendChild(el("p", "qz-wrong-explain", q.explain));
            const review = el("a", "topic-next qz-wrong-review", ui.reviewBtn);
            review.href = q.reviewHref;
            review.target = "_blank";
            review.rel = "noopener";
            if (q.sourceId) {
              review.addEventListener("click", () => recordThreadEvidence("review:" + q.sourceId));
            }
            item.appendChild(review);
            list.appendChild(item);
          });
          wrongSec.appendChild(list);
          const rawWrong = loadProgress().quizWrong;
          const validQuizIds = new Set(questions.map((q) => q.id));
          const remainingWrongCount = new Set(
            Array.isArray(rawWrong) ? rawWrong.filter((id) => typeof id === "string" && validQuizIds.has(id)) : []
          ).size;
          if (remainingWrongCount > 0) {
            const retestBtn = el("button", "cta-button qz-wrong-retest", ui.retestBtn.replace("{n}", String(remainingWrongCount)));
            retestBtn.type = "button";
            retestBtn.addEventListener("click", () => setMode("wrong"));
            wrongSec.appendChild(retestBtn);
          }
        }
        sec.appendChild(wrongSec);
        const retake = el("button", "cta-button qz-retake", ui.retakeLabel);
        retake.type = "button";
        retake.addEventListener("click", () => {
          updateProgress((p) => {
            p.quiz = { picks: [] };
            delete p.quizWrong;
          });
          questions.forEach((q, i) => applyQuestion(q, nodes.get(q.id), undefined, false));
          refresh();
        });
        sec.appendChild(retake);
        const link = el("a", "cta-button cta-gold", ui.viewProfile);
        link.href = "profile.html";
        sec.appendChild(link);
        return sec;
      }

      function showResult() {
        if (resultNode) resultNode.remove();
        resultNode = buildResult();
        root.appendChild(resultNode);
        submitWrap.hidden = true;
      }

      function refresh() {
        const st = quizState();
        const answered = questions.filter((q, i) => st.picks[i] != null).length;
        count.textContent = answered + " / " + questions.length;
        fill.style.width = (answered / questions.length) * 100 + "%";
        if (st.submitted) {
          showResult();
        } else {
          if (resultNode) {
            resultNode.remove();
            resultNode = null;
          }
          submitWrap.hidden = false;
          submitBtn.disabled = answered < questions.length;
          submitHint.textContent =
            answered < questions.length ? ui.submitHint : ui.submitReady;
        }
      }

      questions.forEach((q, qi) => {
        const item = el("article", "qz-item");
        item.id = q.id;
        const head = el("div", "qz-head");
        head.appendChild(el("span", "qz-num", String(qi + 1).padStart(2, "0")));
        head.appendChild(el("span", "qz-dim", data.dimLabels[q.dim]));
        head.appendChild(el("h2", "qz-stem", q.stem));
        item.appendChild(head);

        const choices = el("div", "qz-choices");
        choices.setAttribute("role", "group");
        choices.setAttribute("aria-label", q.stem);
        q.options.forEach((opt, i) => {
          const btn = el("button", "qz-choice");
          btn.type = "button";
          btn.dataset.i = String(i);
          btn.appendChild(el("span", "qz-key", "ABCD"[i]));
          btn.appendChild(el("span", "qz-choice-label", opt));
          const badge = el("span", "qz-badge");
          badge.hidden = true;
          btn.appendChild(badge);
          btn.addEventListener("click", () => {
            if (quizState().submitted) return;
            const saved = updateProgress((p) => {
              p.quiz = isPlainObj(p.quiz) ? p.quiz : {};
              p.quiz.picks = Array.isArray(p.quiz.picks) ? p.quiz.picks : [];
              p.quiz.picks[qi] = i;
            });
            if (!saved) {
              submitHint.textContent = STORAGE_WRITE_ERR;
              return;
            }
            applyQuestion(q, item, i, false);
            refresh();
          });
          choices.appendChild(btn);
        });
        item.appendChild(choices);

        const explain = el("div", "qz-explain");
        explain.hidden = true;
        explain.setAttribute("aria-live", "polite");
        explain.appendChild(el("p", "qz-answer-line"));
        explain.appendChild(el("span", "qz-explain-label", ui.explainLabel));
        explain.appendChild(el("p", "qz-explain-p"));
        appendReview(explain, q);
        item.appendChild(explain);

        root.appendChild(item);
        nodes.set(q.id, item);
        applyQuestion(q, item, quizState().picks[qi], quizState().submitted);
      });

      root.appendChild(submitWrap);
      refresh();

      submitBtn.addEventListener("click", () => {
        const st = quizState();
        if (st.submitted || st.picks.filter((x) => x != null).length < questions.length) return;
        const dims = {};
        let score = 0;
        questions.forEach((q, i) => {
          const d = (dims[q.dim] = dims[q.dim] || { hit: 0, total: 0 });
          d.total += 1;
          if (st.picks[i] === q.answer) {
            d.hit += 1;
            score += 1;
          }
        });
        const saved = updateProgress((p) => {
          p.quiz = isPlainObj(p.quiz) ? p.quiz : {};
          p.quiz.picks = st.picks;
          p.quiz.score = score;
          p.quiz.dims = dims;
          p.quizWrong = questions.filter((q, i) => st.picks[i] !== q.answer).map((q) => q.id);
        });
        if (!saved) {
          submitHint.textContent = STORAGE_WRITE_ERR;
          return;
        }
        questions.forEach((q, i) => applyQuestion(q, nodes.get(q.id), st.picks[i], true));
        refresh();
        resultNode.scrollIntoView({
          behavior: reducedMotion.matches ? "auto" : "smooth",
          block: "nearest",
        });
      });

      formalRefresh = () => {
        const st = quizState();
        questions.forEach((q, i) => applyQuestion(q, nodes.get(q.id), st.picks[i], st.submitted));
        refresh();
      };
    }

    /* ---------- AI 练习：本地判分，全程不写进度 ---------- */

    function renderPractice(root, topicQuestions = null) {
      const strip = el("div", "dc-progress");
      const label = el("p", "dc-progress-label");
      label.appendChild(el("span", "dc-progress-text", ui.progressLabel));
      const count = el("span", "dc-count");
      label.appendChild(count);
      const bar = el("div", "dc-bar");
      const fill = el("span", "dc-bar-fill");
      bar.appendChild(fill);
      strip.append(label, bar);
      const panel = el("div", "qz-practice-panel");
      panel.setAttribute("aria-live", "polite");
      const list = el("div", "qz-practice-list");
      const submitWrap = el("div", "qz-submit");
      const submitBtn = el("button", "cta-button qz-submit-btn", ui.submit);
      submitBtn.type = "button";
      submitBtn.disabled = true;
      const submitHint = el("p", "qz-submit-hint", ui.submitHint);
      submitWrap.append(submitBtn, submitHint);
      submitWrap.hidden = true;
      root.append(strip, panel, list, submitWrap);

      let questions = null;
      let picks = [];
      let submitted = false;
      let resultNode = null;
      let pendingRequest = null;

      function refresh() {
        const total = questions ? questions.length : 10;
        const answered = questions ? picks.filter((x) => x != null).length : 0;
        count.textContent = answered + " / " + total;
        fill.style.width = (answered / total) * 100 + "%";
        if (questions && !submitted) {
          submitBtn.disabled = answered < questions.length;
          submitHint.textContent =
            answered < questions.length ? "答完 " + questions.length + " 题后可提交" : ui.practiceResultNote;
        }
      }

      function clearResult() {
        if (resultNode) {
          resultNode.remove();
          resultNode = null;
        }
      }

      function genButton(label = ui.genBtn) {
        const gen = el("button", "cta-button qz-gen-btn", label);
        gen.type = "button";
        gen.disabled = CHAT_API_BASE === null;
        gen.addEventListener("click", generate);
        return gen;
      }

      function cancelRequest() {
        if (!pendingRequest) return;
        const request = pendingRequest;
        pendingRequest = null;
        clearTimeout(request.timer);
        request.controller.abort();
      }

      function fallbackButton() {
        const fb = el("button", "cta-button qz-fallback-btn", ui.fallbackBtn);
        fb.type = "button";
        fb.addEventListener("click", () => {
          cancelRequest();
          startSet(data.quiz);
        });
        return fb;
      }

      function showIntro() {
        panel.replaceChildren();
        panel.appendChild(el("p", "qz-practice-hint", CHAT_API_BASE === null
          ? "当前未启用在线出题，可直接使用固定题库。"
          : ui.practiceHint + " 每地址每小时最多 6 次生成尝试，失败与取消也可能消耗次数；取消仅停止本次等待。模型审题不能替代人工核对。"));
        panel.append(genButton(), fallbackButton());
        refresh();
      }

      async function generate() {
        if (pendingRequest || CHAT_API_BASE === null) return;
        const request = { controller: new AbortController(), timedOut: false };
        pendingRequest = request;
        request.timer = setTimeout(() => {
          request.timedOut = true;
          request.controller.abort();
        }, 130000);
        panel.replaceChildren();
        panel.appendChild(el("p", "qz-practice-hint", "正在出题并核对材料，最长等待 130 秒；切换模式不会丢失本次请求。"));
        const cancel = el("button", "cta-button qz-cancel-btn", "取消等待");
        cancel.type = "button";
        cancel.addEventListener("click", () => { cancelRequest(); showIntro(); });
        panel.append(cancel, fallbackButton());
        try {
          const resp = await fetch(CHAT_API_BASE + "/api/quiz/practice", { method: "POST", signal: request.controller.signal });
          const payload = await resp.json().catch(() => null);
          if (!resp.ok) {
            const error = new Error("服务请求失败");
            error.status = resp.status;
            error.code = payload?.code || payload?.detail;
            error.retryAfter = payload?.retry_after || Number(resp.headers.get("Retry-After"));
            throw error;
          }
          const qs = payload && payload.questions;
          if (!Array.isArray(qs) || qs.length !== 10 || !qs.every(q =>
            q && typeof q.stem === "string" && Array.isArray(q.options) && q.options.length === 4 &&
            q.options.every(o => typeof o === "string") && Number.isInteger(q.answer) &&
            q.answer >= 0 && q.answer < 4 && typeof q.explain === "string" &&
            ["timeline", "person", "institution"].includes(q.dim))) throw new Error("响应格式异常");
          if (pendingRequest !== request) return;
          startSet(qs);
        } catch (error) {
          if (pendingRequest !== request) return;
          let message = "网络或出题服务暂不可用，请重试或使用固定题库。";
          if (request.timedOut || error.code === "upstream_timeout") message = "本次出题等待超时，可重新尝试或使用固定题库。";
          else if (error.status === 429) message = "本时段生成次数已用尽，失败和取消也计入尝试次数。" +
            (error.retryAfter > 0 ? "约 " + Math.ceil(error.retryAfter / 60) + " 分钟后可重试。" : "请稍后重试。");
          else if (error.code === "generation_failed") message = ui.genFail;
          else if (error.code === "materials_unavailable") message = "出题资料暂不可用，请稍后重试或使用固定题库。";
          showFail(message);
        } finally {
          clearTimeout(request.timer);
          if (pendingRequest === request) pendingRequest = null;
        }
      }

      function showFail(message) {
        panel.replaceChildren();
        panel.appendChild(el("p", "qz-practice-hint", message));
        panel.append(genButton("重新尝试生成"), fallbackButton());
        refresh();
      }

      function startSet(qs) {
        questions = qs;
        picks = new Array(qs.length).fill(null);
        submitted = false;
        clearResult();
        panel.replaceChildren();
        list.replaceChildren();
        qs.forEach((q, qi) => {
          const item = el("article", "qz-item");
          const head = el("div", "qz-head");
          head.appendChild(el("span", "qz-num", String(qi + 1).padStart(2, "0")));
          head.appendChild(el("span", "qz-dim", data.dimLabels[q.dim]));
          head.appendChild(el("h2", "qz-stem", q.stem));
          item.appendChild(head);

          const choices = el("div", "qz-choices");
          choices.setAttribute("role", "group");
          choices.setAttribute("aria-label", q.stem);
          q.options.forEach((opt, i) => {
            const btn = el("button", "qz-choice");
            btn.type = "button";
            btn.dataset.i = String(i);
            btn.appendChild(el("span", "qz-key", "ABCD"[i]));
            btn.appendChild(el("span", "qz-choice-label", opt));
            const badge = el("span", "qz-badge");
            badge.hidden = true;
            btn.appendChild(badge);
            btn.addEventListener("click", () => {
              if (submitted) return;
              picks[qi] = i;
              applyQuestion(q, item, i, submitted);
              refresh();
            });
            choices.appendChild(btn);
          });
          item.appendChild(choices);

          const explain = el("div", "qz-explain");
          explain.hidden = true;
          explain.setAttribute("aria-live", "polite");
          explain.appendChild(el("p", "qz-answer-line"));
          explain.appendChild(el("span", "qz-explain-label", ui.explainLabel));
          explain.appendChild(el("p", "qz-explain-p"));
          appendReview(explain, q);
          item.appendChild(explain);
          list.appendChild(item);
        });
        submitWrap.hidden = false;
        refresh();
      }

      submitBtn.addEventListener("click", () => {
        if (!questions || submitted || picks.filter((x) => x != null).length < questions.length) return;
        submitted = true;
        if (topicQuestions) recordThreadEvidence("topic:yitiaobian");
        const dims = {};
        let score = 0;
        questions.forEach((q, i) => {
          const d = (dims[q.dim] = dims[q.dim] || { hit: 0, total: 0 });
          d.total += 1;
          if (picks[i] === q.answer) {
            d.hit += 1;
            score += 1;
          }
        });
        submitWrap.hidden = true;
        clearResult();
        list.querySelectorAll(".qz-item").forEach((item, i) => applyQuestion(questions[i], item, picks[i], true));
        const sec = el("section", "qz-result");
        sec.appendChild(el("h2", "section-title", ui.resultTitle));
        const scoreP = el("p", "qz-score");
        scoreP.appendChild(el("span", "qz-score-num", String(score)));
        scoreP.appendChild(el("span", "qz-score-total", " / " + questions.length));
        sec.appendChild(scoreP);
        const dimsBox = el("div", "qz-dims");
        ["timeline", "person", "institution"].forEach((d) => {
          const v = dims[d] || { hit: 0, total: 0 };
          const row = el("div", "qz-dim-row");
          row.appendChild(el("span", "qz-dim-name", data.dimLabels[d]));
          row.appendChild(el("span", "qz-dim-frac", v.hit + " / " + v.total));
          const b = el("div", "pf-bar");
          const f = el("span", "pf-bar-fill");
          b.appendChild(f);
          row.appendChild(b);
          row.appendChild(
            el("span", "qz-dim-pct", Math.round((v.hit / (v.total || 1)) * 100) + "%")
          );
          dimsBox.appendChild(row);
          requestAnimationFrame(() => {
            f.style.width = (v.hit / (v.total || 1)) * 100 + "%";
          });
        });
        sec.appendChild(dimsBox);
        sec.appendChild(el("p", "qz-submitted-note", ui.practiceResultNote));
        const again = el("button", "cta-button qz-again-btn", topicQuestions ? "重做专题题" : "再来一组（替换当前题组）");
        again.type = "button";
        again.addEventListener("click", () => {
          if (topicQuestions) startSet(topicQuestions);
          else if (CHAT_API_BASE === null) startSet(data.quiz);
          else generate();
        });
        sec.appendChild(again);
        resultNode = sec;
        root.appendChild(sec);
        refresh();
        sec.scrollIntoView({
          behavior: reducedMotion.matches ? "auto" : "smooth",
          block: "nearest",
        });
      });

      if (topicQuestions) startSet(topicQuestions);
      else showIntro();
      window.addEventListener("pagehide", () => {
        if (!pendingRequest) return;
        cancelRequest();
        showIntro();
      });
    }

    function renderWrongRetest(root) {
      root.replaceChildren();
      const rawWrong = loadProgress().quizWrong;
      const wrongIdSet = new Set(Array.isArray(rawWrong) ? rawWrong.filter((id) => typeof id === "string") : []);
      const questions = data.quiz.filter((q) => wrongIdSet.has(q.id));

      if (!questions.length) {
        const empty = el("section", "qz-retest-empty");
        empty.appendChild(el("h2", "section-title", ui.retestEmptyTitle));
        empty.appendChild(el("p", "", ui.retestEmptyNote));
        const actions = el("div", "qz-retest-actions");
        const toFormal = el("button", "cta-button", ui.retestBackFormal);
        toFormal.type = "button";
        toFormal.addEventListener("click", () => setMode("formal"));
        const toProfile = el("a", "cta-button cta-gold", ui.retestBackProfile);
        toProfile.href = "profile.html";
        actions.append(toFormal, toProfile);
        empty.appendChild(actions);
        root.appendChild(empty);
        return;
      }

      const head = el("div", "qz-retest-head");
      head.appendChild(el("h2", "section-title", ui.retestTitle));
      head.appendChild(el("p", "qz-practice-hint", ui.retestHint));
      root.appendChild(head);

      const strip = el("div", "dc-progress");
      const label = el("p", "dc-progress-label");
      label.appendChild(el("span", "dc-progress-text", ui.progressLabel));
      const count = el("span", "dc-count");
      label.appendChild(count);
      const bar = el("div", "dc-bar");
      const fill = el("span", "dc-bar-fill");
      bar.appendChild(fill);
      strip.append(label, bar);
      root.appendChild(strip);

      const list = el("div", "qz-list");
      const nodes = new Map();
      const picks = new Array(questions.length).fill(null);
      let submitted = false;

      const submitBtn = el("button", "cta-button qz-submit-btn qz-retest-submit", ui.retestSubmit);
      submitBtn.type = "button";
      const submitHint = el("p", "qz-submit-hint");
      const submitBar = el("div", "qz-submit");
      submitBar.append(submitBtn, submitHint);

      const resultBox = el("div", "qz-result");
      resultBox.hidden = true;

      function refresh() {
        const answered = picks.filter((x) => x != null).length;
        count.textContent = answered + " / " + questions.length;
        fill.style.width = (answered / questions.length) * 100 + "%";
        submitBtn.disabled = submitted || answered < questions.length;
        submitBar.hidden = submitted;
        submitHint.textContent = answered >= questions.length ? ui.retestReady : "";
      }

      questions.forEach((q, qi) => {
        const card = el("article", "qz-item");
        const head = el("div", "qz-head");
        head.appendChild(el("span", "qz-num", String(qi + 1).padStart(2, "0")));
        head.appendChild(el("span", "qz-dim", data.dimLabels[q.dim]));
        head.appendChild(el("h3", "qz-stem", q.stem));
        card.appendChild(head);
        const opts = el("div", "qz-choices");
        opts.setAttribute("role", "group");
        opts.setAttribute("aria-label", q.stem);
        q.options.forEach((opt, i) => {
          const btn = el("button", "qz-choice");
          btn.type = "button";
          btn.dataset.i = String(i);
          btn.appendChild(el("span", "qz-key", "ABCD"[i]));
          btn.appendChild(el("span", "qz-choice-label", opt));
          const badge = el("span", "qz-badge");
          badge.hidden = true;
          btn.appendChild(badge);
          btn.addEventListener("click", () => {
            if (submitted) return;
            picks[qi] = i;
            applyQuestion(q, card, i, false);
            refresh();
          });
          opts.appendChild(btn);
        });
        card.appendChild(opts);
        const explain = el("div", "qz-explain");
        explain.hidden = true;
        explain.setAttribute("aria-live", "polite");
        explain.appendChild(el("p", "qz-answer-line"));
        explain.appendChild(el("span", "qz-explain-label", ui.explainLabel));
        explain.appendChild(el("p", "qz-explain-p"));
        appendReview(explain, q);
        card.appendChild(explain);
        nodes.set(q.id, card);
        list.appendChild(card);
      });

      submitBtn.addEventListener("click", () => {
        if (submitted || picks.some((x) => x == null)) return;
        submitted = true;
        const clearedIds = [];
        const stillWrongIds = [];
        questions.forEach((q, qi) => {
          applyQuestion(q, nodes.get(q.id), picks[qi], true);
          if (picks[qi] === q.answer) clearedIds.push(q.id);
          else stillWrongIds.push(q.id);
        });
        const clearedSet = new Set(clearedIds);
        const validIds = new Set(data.quiz.map((q) => q.id));
        let nextWrong = [];
        const saved = updateProgress((p) => {
          const cur = Array.isArray(p.quizWrong) ? p.quizWrong : [];
          nextWrong = [...new Set(cur.filter((id) => typeof id === "string" && validIds.has(id) && !clearedSet.has(id)))];
          p.quizWrong = nextWrong;
        });

        resultBox.replaceChildren();
        resultBox.hidden = false;
        resultBox.appendChild(el("h2", "section-title", ui.retestResultTitle));
        if (!saved) {
          resultBox.appendChild(el("p", "qz-retest-summary is-error", STORAGE_WRITE_ERR));
          const actions = el("div", "qz-retest-actions");
          const toProfile = el("a", "cta-button cta-gold", ui.retestBackProfile);
          toProfile.href = "profile.html";
          actions.appendChild(toProfile);
          resultBox.appendChild(actions);
          refresh();
          resultBox.scrollIntoView({
            behavior: reducedMotion.matches ? "auto" : "smooth",
            block: "nearest",
          });
          return;
        }
        resultBox.appendChild(
          el("p", "qz-retest-summary", ui.retestSummary
            .replace("{cleared}", String(clearedIds.length))
            .replace("{remaining}", String(nextWrong.length)))
        );
        const actions = el("div", "qz-retest-actions");
        if (nextWrong.length > 0) {
          const again = el("button", "cta-button qz-retest-again", ui.retestAgain);
          again.type = "button";
          again.addEventListener("click", () => renderWrongRetest(root));
          actions.appendChild(again);
        } else {
          resultBox.appendChild(el("p", "qz-wrong-empty", ui.retestAllDone));
        }
        const toProfile = el("a", "cta-button cta-gold", ui.retestBackProfile);
        toProfile.href = "profile.html";
        actions.appendChild(toProfile);
        resultBox.appendChild(actions);
        refresh();
        resultBox.scrollIntoView({
          behavior: reducedMotion.matches ? "auto" : "smooth",
          block: "nearest",
        });
      });

      root.append(list, submitBar, resultBox);
      refresh();
    }

    window.addEventListener("storage", (e) => {
      if (e.key !== null && e.key !== PROGRESS_KEY) return;
      if (formalRefresh) formalRefresh();
      if (modeRoots.wrong && !modeRoots.wrong.hidden) renderWrongRetest(modeRoots.wrong);
    });

    const quizParams = new URLSearchParams(location.search);
    const initMode = quizParams.get("mode") === "wrong"
      ? "wrong"
      : quizParams.get("topic") === "yitiaobian"
        ? "topic"
        : "formal";
    setMode(initMode);
    const wantedQuestion = initMode === "formal" ? data.quiz.find(q => q.id === quizParams.get("question")) : null;
    if (wantedQuestion) requestAnimationFrame(() => document.getElementById(wantedQuestion.id)?.scrollIntoView({ block: "start" }));
  }

  /* ---------- 研读笺：纯本地 Canvas 离线生成与脱敏模型 ---------- */

  function wrapCanvasLines(ctx, text, maxWidth, maxLines) {
    if (typeof text !== "string" || !maxLines || maxLines <= 0) return [];
    const cleaned = text.replace(/[\r\n\t\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
    if (!cleaned) return [];
    const chars = Array.from(cleaned);
    const lines = [];
    let current = "";
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const next = current + ch;
      if (current && ctx.measureText(next).width > maxWidth) {
        lines.push(current);
        if (lines.length === maxLines) {
          let last = lines[lines.length - 1];
          const ellipsis = "…";
          while (last && ctx.measureText(last + ellipsis).width > maxWidth) {
            last = Array.from(last).slice(0, -1).join("");
          }
          lines[lines.length - 1] = last + ellipsis;
          return lines;
        }
        current = ch === " " ? "" : ch;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function buildShareCardModel(progress, chatMem, now = new Date()) {
    const p = progress && typeof progress === "object" ? progress : {};
    const m = chatMem && typeof chatMem === "object" ? chatMem : {};
    const sc = data.profileUI.shareCard;
    const day = beijingDay(now);
    const date = String(day.year) + "-" + String(day.month).padStart(2, "0") + "-" + String(day.day).padStart(2, "0");

    const validEvents = new Set(data.timeline.events.map((e) => e.id));
    const readArr = p.timeline && Array.isArray(p.timeline.read) ? p.timeline.read : [];
    const timelineDone = new Set(readArr.filter((id) => typeof id === "string" && validEvents.has(id))).size;

    const endingsMap = p.qinliEndings && typeof p.qinliEndings === "object" ? p.qinliEndings : {};
    let endingsDone = 0;
    let endingsTotal = 0;
    data.qinli.forEach((story) => {
      const list = Array.isArray(story.endings) ? story.endings : [];
      endingsTotal += list.length;
      const saved = Array.isArray(endingsMap[story.id]) ? new Set(endingsMap[story.id]) : null;
      if (saved) {
        list.forEach((e) => { if (saved.has(e.id)) endingsDone++; });
      }
    });

    const quizTotal = data.quiz.length;
    const quizScore = p.quiz && Number.isInteger(p.quiz.score) && p.quiz.score >= 0 && p.quiz.score <= quizTotal
      ? p.quiz.score
      : null;

    let friendCount = 0;
    let topFriend = null;
    data.chatFigures.forEach((fig) => {
      const entry = m[fig.id];
      const roundsNum = entry && typeof entry === "object" ? Number(entry.totalRounds) : 0;
      const rounds = Number.isFinite(roundsNum) && roundsNum > 0 ? Math.floor(roundsNum) : 0;
      if (rounds > 0) {
        friendCount++;
        if (!topFriend || rounds > topFriend.rounds) {
          topFriend = { name: fig.name, rounds, tier: chatTier(rounds) };
        }
      }
    });
    const friendsText = friendCount > 0 && topFriend
      ? sc.statFriendsValue
        .replace("{count}", String(friendCount))
        .replace("{name}", topFriend.name)
        .replace("{tier}", topFriend.tier)
      : sc.statFriendsEmpty;

    const research = normalizeResearch(p.research);
    let threadModel = null;
    if (research) {
      const thread = researchThread(research.activeId);
      const entry = research.byId[research.activeId];
      if (thread && entry) {
        const slots = thread.slots.map((slot) => ({
          title: slot.title,
          filled: slot.keys.some((key) => entry.evidence.includes(key)),
        }));
        threadModel = {
          id: thread.id,
          title: thread.title,
          question: thread.question,
          complete: slots.every((s) => s.filled),
          slots,
          note: typeof entry.note === "string" ? entry.note : "",
        };
      }
    }

    return {
      seal: data.hero.seal || "明",
      subtitle: sc.cardSubtitle,
      date,
      filename: "shimais-daming-card-" + date + ".png",
      thread: threadModel,
      mainQuestion: data.hero.question,
      emptyLabel: sc.emptyThreadLabel,
      emptyNote: sc.emptyThreadNote,
      noteHeading: sc.noteHeading,
      timeline: { label: sc.statTimeline, done: timelineDone, total: data.timeline.events.length },
      endings: { label: sc.statEndings, done: endingsDone, total: endingsTotal },
      quiz: {
        label: sc.statQuiz,
        submitted: quizScore !== null,
        score: quizScore,
        total: quizTotal,
        unsetText: sc.statQuizUnset,
      },
      friends: { label: sc.statFriends, count: friendCount, text: friendsText },
      footer: sc.cardFooter,
    };
  }

  function renderShareCardCanvas(model) {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unavailable");

    const dpr = 2;
    const W = 720;
    const padX = 48;
    const innerX = padX + 36;
    const innerW = W - innerX * 2;
    const fontSerif = '"Noto Serif SC", "Songti SC", "Source Han Serif SC", "STSong", serif';
    const fontSans = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';

    // 先按内容动态测算高度，避免长文本截断或过多留白
    ctx.font = `400 22px ${fontSerif}`;
    const questionLines = model.thread
      ? wrapCanvasLines(ctx, model.thread.question, innerW, 3)
      : wrapCanvasLines(ctx, model.mainQuestion, innerW, 3);
    ctx.font = `400 15px ${fontSans}`;
    const emptyNoteLines = model.thread ? [] : wrapCanvasLines(ctx, model.emptyNote, innerW, 3);
    ctx.font = `400 18px ${fontSerif}`;
    const noteLines = model.thread && model.thread.note
      ? wrapCanvasLines(ctx, model.thread.note, innerW - 36, 9)
      : [];

    let H = 48 + 36 + 52 + 24 + 34; // outer + inner header
    if (model.thread) {
      H += 36 + questionLines.length * 34 + 22;
      H += model.thread.slots.length * 40 + 18;
      if (noteLines.length) {
        H += 22 + 34 + noteLines.length * 30 + 26;
      }
    } else {
      H += 30 + questionLines.length * 36 + 16 + emptyNoteLines.length * 26 + 24;
    }
    H += 24 + 178 + 32 + 44 + 36 + 48; // divider + 2x2 stats + footer + outer bottom

    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);

    // 玄黑底纸
    ctx.fillStyle = "#0c0a09";
    ctx.fillRect(0, 0, W, H);

    // 炭墨卡片面 + 发丝线外框
    const cardX = padX;
    const cardY = 48;
    const cardW = W - padX * 2;
    const cardH = H - 96;
    ctx.fillStyle = "#131211";
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.strokeStyle = "rgba(232, 232, 230, 0.22)";
    ctx.lineWidth = 1;
    ctx.strokeRect(cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1);

    // 顶部鎏金细线
    ctx.fillStyle = "#b08d4f";
    ctx.fillRect(cardX, cardY, cardW, 2);

    // 页眉：朱红方印「明」 + 副标题 + 北京日期
    let y = cardY + 36;
    ctx.fillStyle = "#703329";
    ctx.fillRect(innerX, y, 42, 42);
    ctx.strokeStyle = "rgba(176, 141, 79, 0.7)";
    ctx.lineWidth = 1;
    ctx.strokeRect(innerX + 0.5, y + 0.5, 41, 41);
    ctx.fillStyle = "#e8e8e6";
    ctx.font = `700 24px ${fontSerif}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(model.seal, innerX + 21, y + 22);

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#b08d4f";
    ctx.font = `600 18px ${fontSerif}`;
    ctx.fillText(model.subtitle, innerX + 58, y + 20);
    ctx.fillStyle = "#a29a8b";
    ctx.font = `400 13px ${fontSans}`;
    ctx.fillText(model.date, innerX + 58, y + 39);

    y += 66;
    ctx.strokeStyle = "rgba(232, 232, 230, 0.14)";
    ctx.beginPath();
    ctx.moveTo(innerX, y + 0.5);
    ctx.lineTo(innerX + innerW, y + 0.5);
    ctx.stroke();
    y += 34;

    // 核心研读区
    if (model.thread) {
      ctx.fillStyle = "#b08d4f";
      ctx.font = `700 22px ${fontSerif}`;
      ctx.fillText(model.thread.title, innerX, y);
      y += 36;

      ctx.fillStyle = "#e8e8e6";
      ctx.font = `400 22px ${fontSerif}`;
      questionLines.forEach((line) => {
        ctx.fillText(line, innerX, y);
        y += 34;
      });
      y += 14;

      // 三槽证据链
      model.thread.slots.forEach((slot, idx) => {
        const cy = y + 12;
        if (idx < model.thread.slots.length - 1) {
          ctx.strokeStyle = "rgba(232, 232, 230, 0.16)";
          ctx.beginPath();
          ctx.moveTo(innerX + 7.5, cy + 8);
          ctx.lineTo(innerX + 7.5, cy + 32);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(innerX + 7.5, cy, 6, 0, Math.PI * 2);
        if (slot.filled) {
          ctx.fillStyle = "#b08d4f";
          ctx.fill();
        } else {
          ctx.fillStyle = "#131211";
          ctx.fill();
          ctx.strokeStyle = "#b08d4f";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.fillStyle = slot.filled ? "#e8e8e6" : "#a29a8b";
        ctx.font = `400 16px ${fontSans}`;
        ctx.fillText(slot.title, innerX + 26, cy + 5);
        y += 40;
      });

      // 个人判断笺注
      if (noteLines.length) {
        y += 14;
        const noteH = 36 + noteLines.length * 30 + 22;
        ctx.fillStyle = "rgba(232, 232, 230, 0.03)";
        ctx.fillRect(innerX, y, innerW, noteH);
        ctx.strokeStyle = "rgba(232, 232, 230, 0.14)";
        ctx.lineWidth = 1;
        ctx.strokeRect(innerX + 0.5, y + 0.5, innerW - 1, noteH - 1);
        ctx.fillStyle = "#b08d4f";
        ctx.fillRect(innerX, y, 2, noteH);

        ctx.font = `600 13px ${fontSans}`;
        ctx.fillText(model.noteHeading, innerX + 18, y + 24);
        ctx.fillStyle = "rgba(232, 232, 230, 0.9)";
        ctx.font = `400 18px ${fontSerif}`;
        let ny = y + 54;
        noteLines.forEach((line) => {
          ctx.fillText(line, innerX + 18, ny);
          ny += 30;
        });
        y += noteH + 14;
      }
    } else {
      ctx.fillStyle = "#b08d4f";
      ctx.font = `600 13px ${fontSans}`;
      ctx.fillText(model.emptyLabel, innerX, y);
      y += 30;

      ctx.fillStyle = "#e8e8e6";
      ctx.font = `700 24px ${fontSerif}`;
      questionLines.forEach((line) => {
        ctx.fillText(line, innerX, y);
        y += 36;
      });
      y += 10;

      ctx.fillStyle = "#a29a8b";
      ctx.font = `400 15px ${fontSans}`;
      emptyNoteLines.forEach((line) => {
        ctx.fillText(line, innerX, y);
        y += 26;
      });
      y += 16;
    }

    // 摘要分隔线
    y += 16;
    ctx.strokeStyle = "rgba(232, 232, 230, 0.14)";
    ctx.beginPath();
    ctx.moveTo(innerX, y + 0.5);
    ctx.lineTo(innerX + innerW, y + 0.5);
    ctx.stroke();
    y += 26;

    // 2×2 客观数字摘要
    const stats = [
      { label: model.timeline.label, value: model.timeline.done + " / " + model.timeline.total },
      { label: model.endings.label, value: model.endings.done + " / " + model.endings.total },
      {
        label: model.quiz.label,
        value: model.quiz.submitted ? model.quiz.score + " / " + model.quiz.total : model.quiz.unsetText,
      },
      { label: model.friends.label, value: model.friends.text, compact: true },
    ];
    const gap = 14;
    const cellW = (innerW - gap) / 2;
    const cellH = 76;
    stats.forEach((st, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const cx = innerX + col * (cellW + gap);
      const cy = y + row * (cellH + gap);
      ctx.fillStyle = "rgba(232, 232, 230, 0.025)";
      ctx.fillRect(cx, cy, cellW, cellH);
      ctx.strokeStyle = "rgba(232, 232, 230, 0.14)";
      ctx.lineWidth = 1;
      ctx.strokeRect(cx + 0.5, cy + 0.5, cellW - 1, cellH - 1);

      ctx.fillStyle = "#a29a8b";
      ctx.font = `400 13px ${fontSans}`;
      ctx.fillText(st.label, cx + 16, cy + 25);

      ctx.fillStyle = "#e8e8e6";
      ctx.font = st.compact ? `600 15px ${fontSans}` : `700 22px ${fontSerif}`;
      const valLines = wrapCanvasLines(ctx, st.value, cellW - 32, 1);
      ctx.fillText(valLines[0] || "", cx + 16, cy + 56);
    });

    // 页脚落款
    const footY = cardY + cardH - 28;
    ctx.strokeStyle = "rgba(232, 232, 230, 0.12)";
    ctx.beginPath();
    ctx.moveTo(innerX, footY - 22.5);
    ctx.lineTo(innerX + innerW, footY - 22.5);
    ctx.stroke();

    ctx.fillStyle = "#a29a8b";
    ctx.font = `400 12px ${fontSans}`;
    ctx.textAlign = "center";
    ctx.fillText(model.footer, W / 2, footY);
    ctx.textAlign = "left";

    return canvas;
  }

  /* ---------- 研读画像（只读汇总） ---------- */

  function renderProfile() {
    const ui = data.profileUI;
    app.appendChild(renderPageHead(currentModule.title, currentModule.tagline));
    const wrap = el("div", "container pf-wrap");

    let editingNoteId = null;
    let noteFeedback = null;
    let closeShareOverlay = null;

    function buildResearchNote(current, ui) {
      const box = el("div", "research-note");
      box.appendChild(el("h4", "research-note-title", ui.noteTitle));
      box.appendChild(el("p", "research-note-hint", ui.noteHint));

      const threadId = current.thread.id;
      const savedNote = typeof current.entry.note === "string" ? current.entry.note : "";
      const isEditing = !savedNote || editingNoteId === threadId;

      const status = el("p", "research-note-status");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      const setStatus = (text, isError) => {
        status.textContent = text || "";
        status.classList.toggle("is-error", !!isError);
      };
      if (noteFeedback && noteFeedback.threadId === threadId) {
        setStatus(noteFeedback.text, noteFeedback.isError);
        noteFeedback = null;
      }

      if (!isEditing) {
        const quote = el("blockquote", "research-note-quote", savedNote);
        const actions = el("div", "research-note-actions");
        const editBtn = el("button", "research-note-btn research-note-edit", ui.noteEdit);
        editBtn.type = "button";
        editBtn.addEventListener("click", () => {
          editingNoteId = threadId;
          noteFeedback = null;
          wrap.replaceChildren(buildContent());
        });
        const clearBtn = el("button", "research-note-btn research-note-clear", ui.noteClear);
        clearBtn.type = "button";
        clearBtn.addEventListener("click", () => {
          const res = saveResearchNote(threadId, "");
          if (!res.ok) {
            setStatus(ui.noteStorageFail, true);
            return;
          }
          editingNoteId = null;
          noteFeedback = { threadId, text: ui.noteCleared, isError: false };
          wrap.replaceChildren(buildContent());
        });
        actions.append(editBtn, clearBtn);
        box.append(quote, actions, status);
        return box;
      }

      const input = el("textarea", "research-note-input");
      input.rows = 3;
      input.maxLength = RESEARCH_NOTE_MAX;
      input.placeholder = ui.notePlaceholder;
      input.setAttribute("aria-label", ui.noteTitle);
      input.value = savedNote;

      const bar = el("div", "research-note-bar");
      const count = el("span", "research-note-count");
      const updateCount = () => {
        count.textContent = Array.from(input.value).length + " / " + RESEARCH_NOTE_MAX;
      };
      updateCount();
      input.addEventListener("input", updateCount);

      const actions = el("div", "research-note-actions");
      const saveBtn = el("button", "research-note-btn research-note-btn-primary research-note-save", ui.noteSave);
      saveBtn.type = "button";
      saveBtn.addEventListener("click", () => {
        const cleaned = cleanResearchNote(input.value);
        if (!cleaned) {
          setStatus(ui.noteEmpty, true);
          return;
        }
        const res = saveResearchNote(threadId, cleaned);
        if (!res.ok) {
          setStatus(ui.noteStorageFail, true);
          return;
        }
        editingNoteId = null;
        noteFeedback = { threadId, text: ui.noteSaved, isError: false };
        wrap.replaceChildren(buildContent());
      });
      actions.appendChild(saveBtn);

      if (savedNote) {
        const cancelBtn = el("button", "research-note-btn research-note-cancel", ui.noteCancel);
        cancelBtn.type = "button";
        cancelBtn.addEventListener("click", () => {
          editingNoteId = null;
          noteFeedback = null;
          wrap.replaceChildren(buildContent());
        });
        actions.appendChild(cancelBtn);
      }

      bar.append(count, actions);
      box.append(input, bar, status);
      return box;
    }

    function renderResearchSection() {
      const ui = data.researchUI;
      const section = el("section", "pf-section research-section");
      section.appendChild(el("h2", "section-title", ui.title));
      const current = activeResearch();
      if (!current) {
        const cards = el("div", "research-cards");
        data.researchThreads.forEach((thread) => {
          const card = el("article", "research-card");
          card.appendChild(el("h3", "research-card-title", thread.title));
          card.appendChild(el("p", "research-question", thread.question));
          card.appendChild(el("p", "research-footprint", ui.related + " " + researchFootprintCount(thread) + "/3"));
          const start = el("button", "cta-button research-start", ui.start);
          start.type = "button";
          start.addEventListener("click", () => {
            if (startResearchThread(thread.id)) wrap.replaceChildren(buildContent());
          });
          card.appendChild(start);
          cards.appendChild(card);
        });
        section.appendChild(cards);
        return section;
      }
      section.id = "research-" + current.thread.id;
      const head = el("div", "research-head");
      head.appendChild(el("h3", "research-current-title", current.thread.title));
      head.appendChild(el("p", "research-question", current.thread.question));
      if (current.complete) head.appendChild(el("p", "research-complete", ui.complete));
      section.appendChild(head);
      const chain = el("ol", "research-chain");
      current.thread.slots.forEach((slot, i) => {
        const item = el("li", "research-slot" + (current.filled[i] ? " is-filled" : ""));
        item.appendChild(el("span", "research-dot"));
        const link = el("a", "research-slot-link", slot.title);
        link.href = slot.href;
        if (/^qinli(-play)?\.html/.test(slot.href)) { link.target = "_blank"; link.rel = "noopener"; }
        item.appendChild(link);
        chain.appendChild(item);
      });
      section.appendChild(chain);
      if (current.complete) {
        const review = el("a", "pf-link", ui.review);
        review.href = "#research-" + current.thread.id;
        section.appendChild(review);
        section.appendChild(buildResearchNote(current, ui));
      } else {
        const nextIndex = current.filled.findIndex((filled) => !filled);
        const next = current.thread.slots[nextIndex];
        const link = el("a", "cta-button cta-gold", next.title);
        link.href = next.href;
        if (/^qinli(-play)?\.html/.test(next.href)) { link.target = "_blank"; link.rel = "noopener"; }
        section.appendChild(link);
      }
      const switcher = el("div", "research-switcher");
      switcher.appendChild(el("span", "research-switch", ui.switch));
      data.researchThreads.filter((thread) => thread.id !== current.thread.id).forEach((thread) => {
        const button = el("button", "pf-link research-thread-choice", thread.title);
        button.type = "button";
        button.addEventListener("click", () => {
          editingNoteId = null;
          noteFeedback = null;
          if (startResearchThread(thread.id)) wrap.replaceChildren(buildContent());
        });
        switcher.appendChild(button);
      });
      section.appendChild(switcher);
      return section;
    }

    function buildContent() {
      const box = el("div", "pf-content");
      const read = readIds();
      const p = loadProgress();
      const done = decisionState().done;
      const qSt = quizState();
      const quiz = qSt.submitted ? { score: qSt.score, dims: qSt.dims, picks: qSt.picks } : null;
      const resumeSection = el("section", "pf-section");
      resumeSection.appendChild(el("h2", "section-title", ui.resumeTitle));
      const last = resolveLastRead(p.lastRead);
      if (last) {
        const link = el("a", "cta-button cta-gold", last.label);
        link.href = last.href;
        if (/^qinli(-play)?\.html/.test(link.getAttribute("href"))) { link.target = "_blank"; link.rel = "noopener"; }
        resumeSection.appendChild(link);
      } else {
        resumeSection.appendChild(el("p", "content-note", ui.resumeEmpty));
      }
      box.appendChild(resumeSection);
      box.appendChild(renderResearchSection());

      const foot = el("section", "pf-section");
      foot.appendChild(el("h2", "section-title", ui.footprintTitle));
      const stats = el("div", "pf-stats");

      const tlStat = el("div", "pf-stat");
      tlStat.appendChild(el("p", "pf-stat-title", ui.timelineTitle));
      tlStat.appendChild(
        el("p", "pf-count", read.length + " / " + data.timeline.events.length)
      );
      const tlBar = el("div", "pf-bar");
      const tlFill = el("span", "pf-bar-fill");
      tlBar.appendChild(tlFill);
      tlStat.appendChild(tlBar);
      const tlLink = el("a", "pf-link", ui.timelineLink);
      tlLink.href = "timeline.html";
      tlStat.appendChild(tlLink);
      stats.appendChild(tlStat);

      const dcStat = el("div", "pf-stat");
      dcStat.appendChild(el("p", "pf-stat-title", ui.decisionsTitle));
      dcStat.appendChild(el("p", "pf-count", done.length + " / " + data.decisions.length));
      const seals = el("div", "pf-seals");
      data.decisions.forEach((sc) => {
        const s = el("span", "pf-seal", sc.num);
        if (done.includes(sc.id)) s.classList.add("is-done");
        seals.appendChild(s);
      });
      dcStat.appendChild(seals);
      const dcLink = el("a", "pf-link", ui.decisionsLink);
      dcLink.href = "decisions.html";
      dcStat.appendChild(dcLink);
      stats.appendChild(dcStat);
      const qinliDone = p.qinli && Array.isArray(p.qinli.done) ? p.qinli.done : [];
      const playable = data.qinli.filter((s) => s.playable);
      const completed = playable.filter((s) => qinliDone.includes(s.id));
      const qlStat = el("div", "pf-stat");
      qlStat.appendChild(el("p", "pf-stat-title", ui.qinliTitle));
      qlStat.appendChild(el("p", "pf-count", completed.length + " / " + playable.length));
      qlStat.appendChild(el("p", "pf-endings-line", ui.endingsCollected + " " + collectedEndingCount() + "/" + totalEndingCount()));
      const qlLink = el("a", "pf-link", "继续亲历");
      const currentStory = resolveLastRead({ kind: "qinli", id: p.qinli && p.qinli.current && p.qinli.current.storyId });
      qlLink.href = currentStory ? currentStory.href : "qinli.html";
      qlLink.target = "_blank";
      qlLink.rel = "noopener";
      qlStat.appendChild(qlLink);
      stats.appendChild(qlStat);

      const signals = {
        timeline: read.length > 0,
        decision: done.length > 0,
        cards: !!(p.cards && p.cards.opened),
        chat: !!(p.chat && p.chat.started),
        quiz: !!quiz,
        profile: true,
      };
      const startedModules = data.modules.filter((m) => signals[m.id]).length;
      const mdStat = el("div", "pf-stat");
      mdStat.appendChild(el("p", "pf-stat-title", ui.modulesTitle));
      mdStat.appendChild(
        el("p", "pf-count", startedModules + " / " + data.modules.length)
      );
      const mdBar = el("div", "pf-bar");
      const mdFill = el("span", "pf-bar-fill");
      mdBar.appendChild(mdFill);
      mdStat.appendChild(mdBar);
      const mdLink = el("a", "pf-link", ui.modulesLink);
      mdLink.href = "chat.html";
      mdStat.appendChild(mdLink);
      stats.appendChild(mdStat);
      foot.appendChild(stats);
      foot.appendChild(el("p", "content-note", ui.visitNote));
      box.appendChild(foot);

      const qzSec = el("section", "pf-section");
      const qzHead = el("div", "pf-head-row");
      qzHead.appendChild(el("h2", "section-title", ui.quizTitle));
      if (quiz) {
        qzHead.appendChild(
          el("span", "pf-score-line", ui.quizScoreLabel + " " + quiz.score + " / " + data.quiz.length)
        );
      }
      qzSec.appendChild(qzHead);
      if (quiz) {
        const dims = el("div", "pf-dims");
        ["timeline", "person", "institution"].forEach((d) => {
          const v = (quiz.dims && quiz.dims[d]) || { hit: 0, total: 0 };
          const rate = v.hit / (v.total || 1);
          const row = el("div", "pf-dim-row");
          row.appendChild(el("span", "pf-dim-name", data.dimLabels[d]));
          row.appendChild(el("span", "pf-dim-frac", v.hit + " / " + v.total));
          const b = el("div", "pf-bar");
          const f = el("span", "pf-bar-fill");
          b.appendChild(f);
          row.appendChild(b);
          row.appendChild(el("span", "pf-dim-pct", Math.round(rate * 100) + "%"));
          dims.appendChild(row);
          requestAnimationFrame(() => {
            f.style.width = rate * 100 + "%";
          });
        });
        qzSec.appendChild(dims);
      } else {
        const empty = el("div", "pf-empty");
        empty.appendChild(el("p", "pf-empty-p", ui.quizEmpty));
        const cta = el("a", "cta-button", ui.quizCta);
        cta.href = "quiz.html";
        empty.appendChild(cta);
        qzSec.appendChild(empty);
      }
      box.appendChild(qzSec);

      const hasWrongArray = Array.isArray(p.quizWrong);
      const wrongIds = hasWrongArray ? p.quizWrong : [];
      const wrongIdSet = new Set(wrongIds.filter((id) => typeof id === "string"));
      const wrongQs = data.quiz.filter((q) => wrongIdSet.has(q.id));
      if (wrongQs.length) {
        const wrongSec = el("section", "pf-section pf-wrong");
        wrongSec.appendChild(el("h2", "section-title", ui.wrongTitle));
        const wrongList = el("div", "pf-wrong-list");
        wrongQs.forEach((q) => {
          const row = el("div", "pf-wrong-row");
          row.appendChild(el("p", "pf-wrong-stem", q.stem));
          const link = el("a", "pf-link pf-wrong-link", ui.wrongReviewBtn);
          link.href = q.reviewHref;
          link.target = "_blank";
          link.rel = "noopener";
          if (q.sourceId) {
            link.addEventListener("click", () => recordThreadEvidence("review:" + q.sourceId));
          }
          row.appendChild(link);
          wrongList.appendChild(row);
        });
        wrongSec.appendChild(wrongList);
        const wrongActions = el("div", "pf-wrong-actions");
        const retestLink = el("a", "cta-button pf-wrong-retest", ui.wrongRetestBtn.replace("{n}", String(wrongQs.length)));
        retestLink.href = "quiz.html?mode=wrong";
        wrongActions.appendChild(retestLink);
        wrongSec.appendChild(wrongActions);
        box.appendChild(wrongSec);
      }

      const mem = loadChatMem();
      const safeRounds = (id) => {
        const entry = mem[id];
        const r = isPlainObj(entry) ? Number(entry.totalRounds) : 0;
        return Number.isFinite(r) && r > 0 ? Math.floor(r) : 0;
      };
      const friends = data.chatFigures.filter((f) => safeRounds(f.id) > 0);
      if (friends.length) {
        const oldSec = el("section", "pf-section pf-old");
        oldSec.appendChild(el("h2", "section-title", ui.oldFriendsTitle));
        const oldList = el("div", "pf-old-list");
        friends.forEach((f) => {
          const n = safeRounds(f.id);
          oldList.appendChild(
            el("p", "pf-old-row", ui.oldFriendsLine
              .replace("{人物名}", f.name)
              .replace("{档位}", chatTier(n))
              .replace("{轮数}", String(n)))
          );
        });
        oldSec.appendChild(oldList);
        box.appendChild(oldSec);
      }

      if (quiz) {
        const perfect = quiz.score === data.quiz.length;
        const recSec = el("section", "pf-section");
        recSec.appendChild(el("h2", "section-title", perfect ? ui.perfectTitle : ui.recTitle));
        if (perfect) {
          recSec.appendChild(el("p", "pf-rec-p", ui.perfectNote));
          const deeper = el("a", "cta-button cta-gold", "继续专题 · 理解条件与成本");
          deeper.href = "quiz.html?topic=yitiaobian";
          recSec.appendChild(deeper);
        } else {
          const picks = Array.isArray(quiz.picks) ? quiz.picks : [];
          const pickedWrong = data.quiz.filter((q, i) => Number.isInteger(picks[i]) && picks[i] >= 0 && picks[i] < q.options.length && picks[i] !== q.answer);
          const wrong = hasWrongArray ? pickedWrong.filter((q) => wrongIdSet.has(q.id)) : pickedWrong;
          if (wrong.length) {
            const list = el("ul", "pf-review-list");
            wrong.forEach((q) => {
              const item = el("li");
              item.appendChild(el("p", "pf-rec-p", "答错了：" + q.stem));
              const link = el("a", "topic-next", "回看依据 · " + data.dimLabels[q.dim]);
              link.href = q.reviewHref;
              if (q.sourceId) {
                link.addEventListener("click", () => recordThreadEvidence("review:" + q.sourceId));
              }
              item.appendChild(link);
              list.appendChild(item);
            });
            recSec.appendChild(list);
          } else if (hasWrongArray && pickedWrong.length > 0) {
            recSec.appendChild(el("p", "pf-rec-p", ui.wrongClearedNote));
            const deeper = el("a", "cta-button cta-gold", "继续专题 · 理解条件与成本");
            deeper.href = "quiz.html?topic=yitiaobian";
            recSec.appendChild(deeper);
          } else {
            recSec.appendChild(el("p", "content-note", ui.legacyNote));
            const review = el("a", "topic-next", "从一条鞭法专题继续");
            review.href = "timeline.html?event=e1581";
            recSec.appendChild(review);
          }
        }
        box.appendChild(recSec);
      }

      const shareUi = ui.shareCard;
      const shareSec = el("section", "pf-share");
      shareSec.appendChild(el("h2", "section-title", shareUi.title));
      shareSec.appendChild(el("p", "pf-sync-note", shareUi.note));
      const shareActions = el("div", "pf-share-entry-actions");
      const shareOpenBtn = el("button", "pf-sync-btn pf-sync-btn-primary pf-share-open", shareUi.generateBtn);
      shareOpenBtn.type = "button";
      shareActions.appendChild(shareOpenBtn);
      const shareStatus = el("p", "pf-share-status");
      shareStatus.setAttribute("role", "status");
      shareStatus.setAttribute("aria-live", "polite");
      shareSec.append(shareActions, shareStatus);

      shareOpenBtn.addEventListener("click", () => {
        shareStatus.textContent = "";
        shareStatus.classList.remove("is-error");
        let canvas;
        let dataUrl;
        let model;
        try {
          model = buildShareCardModel(loadProgress(), loadChatMem(), new Date());
          canvas = renderShareCardCanvas(model);
          dataUrl = canvas.toDataURL("image/png");
          if (!dataUrl || !dataUrl.startsWith("data:image/png;base64,")) {
            throw new Error("invalid png");
          }
        } catch {
          shareStatus.textContent = shareUi.exportFail;
          shareStatus.classList.add("is-error");
          return;
        }

        if (closeShareOverlay) closeShareOverlay();

        const overlay = el("div", "pf-share-overlay");
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");
        overlay.setAttribute("aria-labelledby", "pf-share-preview-title");

        const dialog = el("div", "pf-share-dialog");
        const head = el("div", "pf-share-head");
        const title = el("h3", "pf-share-title", shareUi.previewTitle);
        title.id = "pf-share-preview-title";
        const closeBtn = el("button", "pf-sync-btn pf-share-close", shareUi.closeBtn);
        closeBtn.type = "button";
        head.append(title, closeBtn);

        const frame = el("div", "pf-share-frame");
        canvas.className = "pf-share-canvas";
        canvas.setAttribute("aria-label", model.subtitle + " " + model.date);
        frame.appendChild(canvas);

        const footer = el("div", "pf-share-actions");
        const downloadLink = el("a", "pf-sync-btn pf-sync-btn-primary pf-share-download", shareUi.downloadBtn);
        downloadLink.href = dataUrl;
        downloadLink.download = model.filename;
        let objectUrl = null;
        if (typeof canvas.toBlob === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          canvas.toBlob((blob) => {
            if (!blob || !overlay.isConnected) return;
            objectUrl = URL.createObjectURL(blob);
            downloadLink.href = objectUrl;
          }, "image/png");
        }
        const closeFooterBtn = el("button", "pf-sync-btn", shareUi.closeBtn);
        closeFooterBtn.type = "button";
        footer.append(downloadLink, closeFooterBtn);

        dialog.append(head, frame, footer);
        overlay.appendChild(dialog);

        const closeOverlay = () => {
          document.removeEventListener("keydown", onKey);
          overlay.remove();
          if (objectUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
          }
          if (closeShareOverlay === closeOverlay) closeShareOverlay = null;
          if (shareOpenBtn.isConnected) shareOpenBtn.focus();
        };
        const onKey = (ev) => {
          if (ev.key === "Escape") {
            ev.preventDefault();
            closeOverlay();
          }
        };
        overlay.addEventListener("click", (ev) => {
          if (ev.target === overlay) closeOverlay();
        });
        closeBtn.addEventListener("click", closeOverlay);
        closeFooterBtn.addEventListener("click", closeOverlay);
        document.addEventListener("keydown", onKey);
        closeShareOverlay = closeOverlay;
        document.body.appendChild(overlay);
        closeBtn.focus();
      });

      box.appendChild(shareSec);

      const syncUi = ui.sync;
      const syncSec = el("section", "pf-sync");
      syncSec.appendChild(el("h2", "section-title", syncUi.title));
      syncSec.appendChild(el("p", "pf-sync-note", syncUi.note));

      const syncGrid = el("div", "pf-sync-grid");

      const exportCol = el("div", "pf-sync-col");
      const exportOut = el("textarea", "pf-sync-box pf-sync-output");
      exportOut.readOnly = true;
      exportOut.setAttribute("aria-label", syncUi.exportBtn);
      exportOut.placeholder = syncUi.exportPlaceholder;
      const exportActions = el("div", "pf-sync-actions");
      const exportBtn = el("button", "pf-sync-btn pf-sync-btn-primary", syncUi.exportBtn);
      exportBtn.type = "button";
      exportBtn.classList.add("pf-sync-export");
      const copyBtn = el("button", "pf-sync-btn pf-sync-copy", syncUi.copyBtn);
      copyBtn.type = "button";
      exportActions.append(exportBtn, copyBtn);
      exportCol.append(exportOut, exportActions);

      const importCol = el("div", "pf-sync-col");
      const importLabel = el("label", "pf-sync-label", syncUi.importLabel);
      const importIn = el("textarea", "pf-sync-box pf-sync-input");
      importIn.id = "pf-sync-input";
      importLabel.setAttribute("for", importIn.id);
      importIn.placeholder = syncUi.importPlaceholder;
      importIn.setAttribute("spellcheck", "false");
      const importActions = el("div", "pf-sync-actions");
      const importBtn = el("button", "pf-sync-btn pf-sync-btn-primary pf-sync-import", syncUi.importBtn);
      importBtn.type = "button";
      importActions.appendChild(importBtn);
      importCol.append(importLabel, importIn, importActions);

      syncGrid.append(exportCol, importCol);
      syncSec.appendChild(syncGrid);

      const syncStatus = el("p", "pf-sync-status");
      syncStatus.setAttribute("role", "status");
      syncStatus.setAttribute("aria-live", "polite");
      const setSyncStatus = (text, isError) => {
        syncStatus.textContent = text || "";
        syncStatus.classList.toggle("is-error", !!isError);
      };
      if (lastSyncStatus) {
        setSyncStatus(lastSyncStatus.text, lastSyncStatus.isError);
        lastSyncStatus = null;
      }
      syncSec.appendChild(syncStatus);

      exportBtn.addEventListener("click", () => {
        exportOut.value = encodeSyncCode(loadProgress(), loadChatMem());
        setSyncStatus("", false);
      });

      copyBtn.addEventListener("click", () => {
        if (!exportOut.value) {
          exportOut.value = encodeSyncCode(loadProgress(), loadChatMem());
        }
        const value = exportOut.value;
        const fallback = () => {
          exportOut.focus();
          exportOut.select();
          setSyncStatus(syncUi.copyFailMsg, true);
        };
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          navigator.clipboard.writeText(value).then(
            () => setSyncStatus(syncUi.copiedMsg, false),
            fallback,
          );
        } else {
          fallback();
        }
      });

      importBtn.addEventListener("click", () => {
        const decoded = decodeSyncCode(importIn.value);
        if (!decoded.ok) {
          const msg = decoded.reason === "empty"
            ? syncUi.errEmpty
            : decoded.reason === "too_long"
              ? syncUi.errTooLong
              : syncUi.errInvalid;
          setSyncStatus(msg, true);
          return;
        }
        const hasLocal =
          Object.keys(sanitizeSyncProgress(loadProgress())).length > 0 ||
          Object.keys(sanitizeSyncChatMem(loadChatMem(), false)).length > 0;
        if (hasLocal && !window.confirm(syncUi.confirmOverwrite)) {
          setSyncStatus(syncUi.importCancelled, false);
          return;
        }
        if (!writeProgress(decoded.progress)) {
          setSyncStatus(syncUi.errStorageFail, true);
          return;
        }
        if (!saveChatMem(decoded.chatMem)) {
          setSyncStatus(syncUi.errStorageFail, true);
          return;
        }
        lastSyncStatus = { text: syncUi.importSuccess, isError: false };
        wrap.replaceChildren(buildContent());
      });

      box.appendChild(syncSec);
      box.appendChild(el("p", "pf-privacy", ui.privacy));
      requestAnimationFrame(() => {
        tlFill.style.width = (read.length / data.timeline.events.length) * 100 + "%";
        mdFill.style.width = (startedModules / data.modules.length) * 100 + "%";
      });
      return box;
    }

    let lastSyncStatus = null;
    wrap.appendChild(buildContent());
    app.appendChild(wrap);

    window.addEventListener("storage", (e) => {
      if (e.key !== null && e.key !== PROGRESS_KEY && e.key !== CHATMEM_KEY) return;
      if (closeShareOverlay) closeShareOverlay();
      editingNoteId = null;
      noteFeedback = null;
      lastSyncStatus = null;
      wrap.replaceChildren(buildContent());
    });
  }

  /* ---------- 人物对话 ---------- */

  function renderChat() {
    const ui = data.chatUI;
    const figures = data.chatFigures;
    app.appendChild(renderPageHead(ui.headTitle, ui.headHint));

    const online = CHAT_API_BASE !== null;

    const wrap = el("div", "container ct-wrap");
    const sessions = {};
    let chatMem = loadChatMem();
    let current = figures[0].id;
    const wanted = new URLSearchParams(window.location.search).get("figure");
    if (wanted && figures.some((f) => f.id === wanted)) current = wanted;

    const picker = el("div", "ct-picker");
    picker.setAttribute("aria-label", ui.pickerLabel);
    const pickerBtns = new Map();
    const tierNodes = new Map();
    figures.forEach((f) => {
      const b = el("button", "ct-figure");
      b.type = "button";
      const img = el("img");
      img.src = f.img;
      img.alt = f.name;
      img.loading = "lazy";
      img.decoding = "async";
      b.appendChild(img);
      const meta = el("span", "ct-figure-meta");
      meta.appendChild(el("span", "ct-figure-name", f.name));
      meta.appendChild(el("span", "ct-figure-era", f.era));
      const tier = el("span", "ct-tier", ui.tierLabelPrefix + "初见");
      meta.appendChild(tier);
      tierNodes.set(f.id, tier);
      b.appendChild(meta);
      b.addEventListener("click", () => select(f.id));
      picker.appendChild(b);
      pickerBtns.set(f.id, b);
    });
    wrap.appendChild(picker);

    const personBar = el("div", "ct-person-bar");
    const qinliLink = el("a", "ct-qinli-link", ui.qinliLink);
    const qinliBadge = el("span", "ct-qinli-badge", ui.qinliDoneBadge);
    qinliBadge.hidden = true;
    const forgetBtn = el("button", "ct-forget-btn", ui.forgetBtn);
    forgetBtn.type = "button";
    personBar.append(qinliLink, qinliBadge, forgetBtn);
    wrap.appendChild(personBar);

    const conv = el("section", "ct-conv");
    const offlineNote = el("p", "ct-offline", ui.offline);
    offlineNote.hidden = true;
    conv.appendChild(offlineNote);

    const memNote = el("p", "ct-memory-note");
    memNote.hidden = true;
    conv.appendChild(memNote);

    conv.appendChild(el("p", "qz-practice-hint ct-privacy", online
      ? "在线对话：发送的问题及近期对话会传至本站后端和模型服务。请勿输入个人隐私；实际日志与保留期限需向部署方确认。"
      : "当前为离线剧本模式，不发送对话；可使用推荐问题了解人物立场。"));
    const status = el("p", "qz-practice-hint ct-status");
    status.setAttribute("role", "status");
    conv.appendChild(status);
    const sourceRef = el("div", "ct-source-ref");
    sourceRef.hidden = true;
    conv.appendChild(sourceRef);
    const chips = el("div", "ct-chips");
    conv.appendChild(chips);

    const flow = el("div", "ct-flow");
    conv.appendChild(flow);

    const inputArea = el("div", "ct-input");
    const text = el("textarea", "ct-text");
    text.rows = 2;
    text.placeholder = ui.inputPlaceholder;
    text.setAttribute("aria-label", ui.askLabel || ui.inputPlaceholder);
    const sendBtn = el("button", "cta-button ct-send", ui.send);
    sendBtn.type = "button";
    inputArea.append(text, sendBtn);
    conv.appendChild(inputArea);

    const endArea = el("div", "ct-end");
    endArea.hidden = true;
    endArea.appendChild(el("p", "ct-end-text", ui.roundEnd));
    const switchBtn = el("button", "cta-button ct-end-btn", ui.switchFigure);
    switchBtn.type = "button";
    const restartBtn = el("button", "cta-button cta-gold ct-end-btn", ui.restart);
    restartBtn.type = "button";
    endArea.append(switchBtn);
    conv.append(endArea, restartBtn);
    wrap.appendChild(conv);
    app.appendChild(wrap);

    const disclaimer = el("p", "ct-disclaimer", ui.disclaimer);
    document.body.appendChild(disclaimer);

    function session() {
      if (!sessions[current]) {
        const mem = chatMem[current];
        const restored = mem && Array.isArray(mem.history)
          ? mem.history
              .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
              .slice(-CHATMEM_HISTORY_MAX)
              .map((m) => ({ role: m.role, content: m.content }))
          : [];
        sessions[current] = {
          messages: restored,
          offline: !online,
          pending: false,
          error: "",
          baseUsers: restored.filter((m) => m.role === "user").length,
          generation: 0,
        };
      }
      return sessions[current];
    }

    function figure() {
      return figures.find((f) => f.id === current);
    }

    function rounds() {
      const s = session();
      return Math.max(0, s.messages.filter((m) => m.role === "user").length - s.baseUsers);
    }

    function messageNode(m) {
      const box = el("div", "ct-msg " + (m.role === "user" ? "ct-user" : "ct-figure"));
      box.appendChild(el("span", "ct-who", m.role === "user" ? ui.youLabel : figure().name));
      box.appendChild(el("p", "ct-text", m.content));
      if (m.note) box.appendChild(el("p", "ct-note", m.note));
      return box;
    }

    function paintFlow() {
      flow.replaceChildren();
      session().messages.forEach((m) => flow.appendChild(messageNode(m)));
      if (session().pendingNode) flow.appendChild(session().pendingNode);
    }

    function paintChips() {
      chips.replaceChildren();
      chips.appendChild(el("span", "ct-chips-label", ui.askLabel));
      const f = figure();
      f.qas.forEach((qa) => {
        const c = el("button", "ct-chip", qa.q);
        c.type = "button";
        c.addEventListener("click", () => send(qa.q));
        chips.appendChild(c);
      });
      const tier = chatTier((chatMem[current] && chatMem[current].totalRounds) || 0);
      if (tier !== "初见" && Array.isArray(f.deepQuestions)) {
        f.deepQuestions.forEach((q) => {
          const c = el("button", "ct-chip ct-chip-deep");
          c.type = "button";
          c.appendChild(el("span", "ct-deep-badge", ui.deepBadge));
          c.appendChild(el("span", "ct-chip-text", q));
          c.addEventListener("click", () => send(q));
          chips.appendChild(c);
        });
      }
    }

    function paintMem() {
      const mem = chatMem[current];
      const topics = mem && Array.isArray(mem.lastTopics) ? mem.lastTopics.filter(Boolean) : [];
      memNote.textContent = topics.length ? ui.memoryHintPrefix + topics.join("、") : "";
      memNote.hidden = !topics.length;
      figures.forEach((f) => {
        const node = tierNodes.get(f.id);
        if (node) node.textContent = ui.tierLabelPrefix + chatTier((chatMem[f.id] && chatMem[f.id].totalRounds) || 0);
      });
      forgetBtn.hidden = !mem;
      const storyId = figure().qinliStory;
      qinliLink.href = "qinli-play.html?story=" + storyId;
      qinliLink.target = "_blank";
      qinliLink.rel = "noopener";
      const done = loadProgress();
      const doneIds = done.qinli && Array.isArray(done.qinli.done) ? done.qinli.done : [];
      qinliBadge.hidden = !doneIds.includes(storyId);
    }

    function cleanTopic(value) {
      return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "") : "";
    }

    function saveMem(id, s) {
      const latest = loadChatMem();
      const mem = isPlainObj(latest[id]) ? latest[id] : { history: [], totalRounds: 0, lastTopics: [], lastVisit: 0 };
      const history = s.messages
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => ({ role: m.role, content: m.content }))
        .slice(-CHATMEM_HISTORY_MAX);
      const topics = (Array.isArray(mem.lastTopics) ? mem.lastTopics : []).map(cleanTopic).filter((topic) => topic.trim());
      const lastUser = [...s.messages].reverse().find((m) => m.role === "user");
      if (lastUser) {
        const topic = Array.from(cleanTopic(lastUser.content)).slice(0, CHATMEM_TOPIC_MAX).join("");
        if (topic) topics.push(topic);
      }
      latest[id] = {
        history,
        totalRounds: (Number(mem.totalRounds) || 0) + 1,
        lastTopics: topics.slice(-3),
        lastVisit: Date.now(),
      };
      const ok = saveChatMem(latest);
      if (ok) chatMem = latest;
      return ok;
    }

    function refreshInput() {
      const s = session();
      const ended = rounds() >= ui.roundsMax;
      inputArea.hidden = ended;
      endArea.hidden = !ended;
      sendBtn.disabled = s.pending || ended;
      text.disabled = s.pending || ended;
      chips.querySelectorAll("button").forEach((b) => { b.disabled = s.pending || ended; });
      status.textContent = s.error || (s.pending ? ui.thinking : "问题最多 500 字，同一人物每次处理一个问题。");
      offlineNote.hidden = !s.offline;
      conv.setAttribute("aria-busy", String(s.pending));
    }

    let activeSourceRef = null;
    let userTouchedFigure = false;

    function clearSourceRef() {
      if (!activeSourceRef) return;
      const ref = activeSourceRef;
      const prevSession = sessions[ref.figure];
      if (prevSession && prevSession.draft === ref.prefill) {
        prevSession.draft = "";
      }
      if (current === ref.figure && text.value === ref.prefill) {
        text.value = "";
      }
      activeSourceRef = null;
      sourceRef.hidden = true;
      sourceRef.replaceChildren();
    }

    function select(id, keepRef) {
      if (!keepRef && id !== current) {
        userTouchedFigure = true;
        clearSourceRef();
      }
      session().draft = text.value;
      current = id;
      text.value = session().draft || "";
      pickerBtns.forEach((b, fid) => b.classList.toggle("is-current", fid === id));
      offlineNote.hidden = !session().offline;
      paintChips();
      paintMem();
      paintFlow();
      refreshInput();
      flow.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "nearest" });
    }

    function scriptReply(message, fig) {
      const f = fig || figure();
      const hit =
        f.qas.find((qa) => qa.q === message) ||
        f.qas.find((qa) => qa.keywords.some((k) => message.includes(k)));
      return hit ? hit.a : f.fallback;
    }

    async function send(message) {
      userTouchedFigure = true;
      const msg = (message || "").trim();
      const s = session();
      if (s.pending || rounds() >= ui.roundsMax) return;
      if (!msg || Array.from(msg).length > 500) {
        s.error = "问题须为 1–500 字，请缩短后再发送。";
        refreshInput();
        return;
      }
      const sentId = current;
      const sentFig = figure();
      const generation = s.generation;
      const isCurrentRequest = () => sessions[sentId] === s && s.generation === generation;
      // 恢复的历史会一起进上下文，但后端单次上限为 20 条，故最多带 19 条历史。
      const history = s.messages.slice(-Math.max(2, ui.historyRounds * 2 - 1)).map((m) => ({
        role: m.role,
        content: Array.from(m.content).slice(0, m.role === "user" ? 500 : 2000).join(""),
      }));
      while (history.reduce((n, m) => n + Array.from(m.content).length, Array.from(msg).length) > 20000) {
        history.splice(0, 2);
      }
      s.error = "";
      s.pending = true;
      s.messages.push({ role: "user", content: msg });
      text.value = "";
      const pending = el("div", "ct-msg ct-figure ct-pending");
      pending.appendChild(el("span", "ct-who", sentFig.name));
      pending.appendChild(el("p", "ct-text", ui.thinking));
      const cold = el("p", "ct-cold", ui.coldStart);
      cold.hidden = true;
      pending.appendChild(cold);
      s.pendingNode = pending;
      paintFlow();
      refreshInput();
      flow.scrollTop = flow.scrollHeight;
      const coldTimer = setTimeout(() => { cold.hidden = false; }, ui.coldHintMs);
      const ctrl = new AbortController();
      s.controller = ctrl;
      const timer = setTimeout(() => ctrl.abort(), ui.timeoutMs);
      let reply;
      let note = null;
      let counted = false;
      try {
        if (!online) {
          reply = scriptReply(msg, sentFig);
        } else {
          const mem = chatMem[sentId];
          const payload = { figure: sentId, history, message: msg };
          if (mem && (Number(mem.totalRounds) || 0) > 0) {
            payload.memory = {
              tier: chatTier(mem.totalRounds),
              lastTopics: Array.isArray(mem.lastTopics) ? mem.lastTopics.map(cleanTopic).filter((topic) => topic.trim()).slice(0, 3) : [],
            };
          }
          const resp = await fetch(CHAT_API_BASE + "/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: ctrl.signal,
          });
          if (!isCurrentRequest()) return;
          const body = await resp.json().catch(() => null);
          if (!isCurrentRequest()) return;
          if (!resp.ok) {
            const message = resp.status === 429 ? "本时段提问次数已用尽，请稍后再试。"
              : [400, 404, 413, 422].includes(resp.status) ? "请求被拒绝，请检查人物及输入长度。" : "服务暂不可用";
            const error = new Error(typeof body?.detail === "string" ? body.detail : message);
            error.status = resp.status;
            throw error;
          }
          if (typeof body?.reply !== "string" || !body.reply.trim()) throw new Error("服务返回格式异常");
          reply = body.reply;
          note = typeof body.note === "string" ? body.note : null;
          s.offline = false;
          counted = true;
        }
      } catch (error) {
        if (!isCurrentRequest()) return;
        if ([400, 404, 413, 422, 429].includes(error.status)) {
          s.messages.pop();
          s.error = error.message + "（本次未计入对话回合）";
          s.draft = msg;
          if (current === sentId) text.value = msg;
        } else {
          s.offline = true;
          s.error = (error.name === "AbortError" ? "等待超时" : "在线服务暂不可用") + "，本次改用离线剧本；下次可重新尝试在线对话。";
          reply = scriptReply(msg, sentFig);
        }
      } finally {
        clearTimeout(timer);
        clearTimeout(coldTimer);
        pending.remove();
        if (isCurrentRequest()) {
          s.pending = false;
          s.pendingNode = null;
          s.controller = null;
        }
      }
      if (!isCurrentRequest()) return;
      if (counted && reply != null) recordThreadEvidence("chat:" + sentId);
      if (reply != null) {
        s.messages.push({ role: "assistant", content: reply, note });
        markChatStarted();
      }
      if (counted) {
        if (!saveMem(sentId, s)) s.error = STORAGE_WRITE_ERR;
        if (current === sentId) {
          paintMem();
          paintChips();
        }
      }
      if (current === sentId) {
        paintFlow();
        refreshInput();
        flow.scrollTop = flow.scrollHeight;
      }
    }

    sendBtn.addEventListener("click", () => send(text.value));
    forgetBtn.addEventListener("click", () => {
      if (!window.confirm(ui.forgetConfirm)) return;
      const latest = loadChatMem();
      delete latest[current];
      if (!saveChatMem(latest)) {
        session().error = "当前浏览器禁止写入本地存储（如隐私模式或空间已满），未能忘记该人物记忆。";
        refreshInput();
        return;
      }
      chatMem = latest;
      userTouchedFigure = true;
      clearSourceRef();
      const s = sessions[current];
      if (s) {
        s.controller?.abort();
        s.generation += 1;
        s.messages = [];
        s.baseUsers = 0;
        s.error = "";
        s.pending = false;
        s.pendingNode?.remove();
        s.pendingNode = null;
        s.controller = null;
      }
      paintMem();
      paintChips();
      paintFlow();
      refreshInput();
    });
    text.addEventListener("input", () => {
      if (text.value.trim()) userTouchedFigure = true;
    });
    text.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        send(text.value);
      }
    });
    switchBtn.addEventListener("click", () => {
      picker.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
    });
    restartBtn.addEventListener("click", () => {
      userTouchedFigure = true;
      clearSourceRef();
      session().controller?.abort();
      delete sessions[current];
      text.value = "";
      select(current, true);
      text.focus();
    });

    window.addEventListener("storage", (e) => {
      if (e.key === null || e.key === CHATMEM_KEY) {
        chatMem = loadChatMem();
        paintMem();
        paintChips();
      } else if (e.key === PROGRESS_KEY) {
        paintMem();
      }
    });

    async function loadSourceRef() {
      const wantedSource = new URLSearchParams(window.location.search).get("source");
      if (!wantedSource || !/^[a-z]+\/c[1-9]\d*$/.test(wantedSource)) return;
      try {
        const response = await fetch("materials.json");
        if (!response.ok) return;
        const payload = await response.json();
        if (!payload || !Array.isArray(payload.sources)) return;
        const material = payload.sources.find(
          (s) => s && s.id === wantedSource &&
            typeof s.title === "string" && s.title.trim().length > 0 &&
            typeof s.source === "string" &&
            figures.some((f) => f.id === s.figure)
        );
        if (!material || userTouchedFigure || text.value.trim() || session().pending || rounds() > 0) return;
        if (current !== material.figure) select(material.figure, true);

        const main = el("div", "ct-source-ref-main");
        main.appendChild(el("span", "ct-source-ref-label", ui.sourceRefLabel));
        main.appendChild(el("span", "ct-source-ref-title", material.title));
        if (material.source.trim()) {
          main.appendChild(el("span", "ct-source-ref-source", material.source));
        }
        const meta = el("div", "ct-source-ref-meta");
        meta.appendChild(el("span", "ct-source-ref-notice", ui.sourceRefNotice));
        const back = el("a", "ct-source-ref-link", ui.sourceRefBack);
        back.href = "search.html?source=" + encodeURIComponent(material.id);
        back.target = "_blank";
        back.rel = "noopener";
        meta.appendChild(back);
        sourceRef.replaceChildren(main, meta);
        sourceRef.hidden = false;

        const prefill = ui.sourceRefPromptTpl.replace("{title}", material.title);
        activeSourceRef = {
          id: material.id,
          figure: material.figure,
          title: material.title,
          source: material.source,
          prefill,
        };
        if (!session().pending && rounds() < ui.roundsMax && !text.value.trim()) {
          text.value = prefill;
          session().draft = prefill;
        }
      } catch {
        /* 加载或校验失败时静默降级为普通对话页 */
      }
    }

    select(current, true);
    loadSourceRef();
  }

  /* ---------- 帝王首辅关系全图 ---------- */

  function renderRelations() {
    const ui = data.relationsUI;
    const rl = data.relations;
    app.appendChild(renderPageHead(ui.headTitle, ui.headHint));

    const wrap = el("div", "container rl-wrap");
    const span = ui.axisEnd - ui.axisStart;
    const pct = (y) => ((y - ui.axisStart) / span) * 100;

    const endLabels = {};
    ui.endCategories.forEach((c) => (endLabels[c.kind] = c.label));
    let endMode = false;

    const modes = el("div", "rl-modes");
    modes.setAttribute("role", "group");
    modes.setAttribute("aria-label", ui.modeLabels.tenure + " / " + ui.modeLabels.end);
    const modeBtns = {};
    [["tenure", ui.modeLabels.tenure], ["end", ui.modeLabels.end]].forEach(([key, label]) => {
      const b = el("button", "rl-mode", label);
      b.type = "button";
      b.addEventListener("click", () => {
        endMode = key === "end";
        applyMode();
      });
      modeBtns[key] = b;
      modes.appendChild(b);
    });
    wrap.appendChild(modes);

    const legend = el("div", "rl-legend");
    function buildLegend() {
      legend.replaceChildren();
      if (!endMode) {
        ui.legend.forEach((g) => {
          const item = el("span", "rl-legend-item");
          item.appendChild(el("span", "rl-swatch rl-swatch-" + g.kind));
          item.appendChild(el("span", "rl-legend-label", g.label));
          legend.appendChild(item);
        });
        legend.appendChild(el("p", "rl-legend-note", ui.legendNote));
      } else {
        const tally = {};
        [...rl.emperors, ...rl.chiefs, ...rl.guests].forEach(
          (p) => (tally[p.endType] = (tally[p.endType] || 0) + 1)
        );
        ui.endCategories.forEach((c) => {
          const item = el("span", "rl-legend-item");
          item.appendChild(el("span", "rl-swatch rl-end-swatch-" + c.kind));
          item.appendChild(el("span", "rl-legend-label", c.label + " " + (tally[c.kind] || 0)));
          legend.appendChild(item);
        });
        legend.appendChild(el("p", "rl-legend-note", ui.endLegendNote));
      }
    }
    wrap.appendChild(legend);

    const ticks = [];
    for (let y = ui.axisStart; y <= ui.axisEnd; y += ui.axisStep) ticks.push(y);
    if (ticks[ticks.length - 1] !== ui.axisEnd) ticks.push(ui.axisEnd);

    const overlay = el("div", "rl-overlay");
    overlay.hidden = true;
    const dialog = el("div", "rl-card");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "rl-card-title");
    const closeBtn = el("button", "rl-close", ui.close);
    closeBtn.type = "button";
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    let lastBar = null;

    function closeCard() {
      overlay.hidden = true;
      if (lastBar) lastBar.focus();
    }
    closeBtn.addEventListener("click", closeCard);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeCard();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !overlay.hidden) closeCard();
    });

    function openCard(kind, p, bar) {
      lastBar = bar;
      dialog.replaceChildren(closeBtn);
      const cardTitle = el("h3", "rl-card-name", kind === "emperor" && p.fullName ? p.name + "（" + p.fullName + "）" : p.name);
      cardTitle.id = "rl-card-title";
      dialog.appendChild(cardTitle);
      const rows = [];
      if (kind === "emperor") {
        rows.push([ui.cardLabels.era, p.era]);
        rows.push([ui.cardLabels.tenure, p.from + "–" + p.to]);
        rows.push([ui.cardLabels.reign, p.from + "–" + p.to + (p.note ? " · " + p.note : "")]);
      } else {
        rows.push([ui.cardLabels.identity, kind === "chief" ? ui.chiefIdentity : p.office]);
        rows.push([ui.cardLabels.tenure, p.segments.map((s) => s[0] + "–" + s[1]).join("、")]);
        rows.push([ui.cardLabels.lord, p.lord]);
        rows.push([ui.cardLabels.tag, p.tag]);
        rows.push([ui.cardLabels.end, p.end]);
        rows.push([ui.cardLabels.note, p.note]);
      }
      rows.forEach(([label, value]) => {
        const row = el("div", "rl-card-row");
        row.appendChild(el("span", "rl-card-label", label));
        row.appendChild(el("span", "rl-card-value", value));
        dialog.appendChild(row);
      });
      const catRow = el("div", "rl-card-row rl-card-endtype");
      catRow.appendChild(el("span", "rl-card-label", ui.cardLabels.endType));
      catRow.appendChild(el("span", "rl-card-value", endLabels[p.endType] || ""));
      dialog.appendChild(catRow);
      if (p.cbdbUrl) {
        const link = el("a", "topic-next cbdb-link", "CBDB 人物条目 ↗");
        link.href = p.cbdbUrl;
        link.target = "_blank";
        link.rel = "noopener";
        dialog.appendChild(link);
      }
      overlay.hidden = false;
      closeBtn.focus();
    }

    const scroll = el("div", "rl-scroll");
    const chart = el("div", "rl-chart");

    const axis = el("div", "rl-axis");
    axis.appendChild(el("span", "rl-name-cell rl-axis-name", ui.axisName));
    const axisTrack = el("div", "rl-track");
    ticks.forEach((y, i) => {
      const t = el("span", "rl-tick", String(y));
      if (i === 0) t.classList.add("is-first");
      if (i === ticks.length - 1) t.classList.add("is-last");
      t.style.left = pct(y) + "%";
      axisTrack.appendChild(t);
    });
    axis.appendChild(axisTrack);
    chart.appendChild(axis);

    const lanes = el("div", "rl-lanes");
    const grid = el("div", "rl-grid");
    ticks.forEach((y) => {
      const g = el("span", "rl-gridline");
      g.style.left = pct(y) + "%";
      grid.appendChild(g);
    });
    lanes.appendChild(grid);

    [
      { kind: "emperor", people: rl.emperors },
      { kind: "chief", people: rl.chiefs },
      { kind: "guest", people: rl.guests },
    ].forEach((lane) => {
      const section = el("section", "rl-lane rl-lane-" + lane.kind);
      const head = el("div", "rl-lane-head");
      head.appendChild(el("span", "rl-name-cell rl-lane-title", ui.lanes[lane.kind]));
      const headTrack = el("div", "rl-track");
      headTrack.appendChild(
        el("span", "rl-lane-count", lane.people.length + " " + ui.laneUnits[lane.kind])
      );
      head.appendChild(headTrack);
      section.appendChild(head);

      lane.people.forEach((p) => {
        const row = el("div", "rl-row");
        const nameCell = el("span", "rl-name-cell rl-person");
        if (lane.kind === "emperor" && p.fullName) {
          nameCell.appendChild(el("span", "rl-person-name", p.name));
          nameCell.appendChild(el("span", "rl-person-full", p.fullName));
        } else {
          nameCell.textContent = p.name;
        }
        row.appendChild(nameCell);
        const track = el("div", "rl-track");
        const segs = lane.kind === "emperor" ? [[p.from, p.to]] : p.segments;
        segs.forEach((s, si) => {
          const bar = el("button", "rl-bar rl-bar-" + lane.kind);
          bar.type = "button";
          bar.dataset.end = p.endType;
          if (lane.kind === "guest" && p.office.startsWith("布衣")) bar.classList.add("is-civilian");
          const left = pct(s[0]);
          bar.style.left = left + "%";
          bar.style.width = Math.max(pct(s[1]) - left, 0.45) + "%";
          bar.setAttribute("aria-label", p.name + " " + s[0] + "–" + s[1]);
          if (s[1] - s[0] >= 18) {
            bar.classList.add("is-wide");
            bar.appendChild(el("span", "rl-bar-label", p.name));
          } else if (si === segs.length - 1) {
            bar.appendChild(el("span", "rl-bar-label is-out", p.name));
          }
          bar.addEventListener("click", () => openCard(lane.kind, p, bar));
          track.appendChild(bar);
        });
        row.appendChild(track);
        section.appendChild(row);
      });

      if (lane.kind === "chief") {
        const gap = el("div", "rl-gap");
        gap.style.left = "var(--rl-name-w)";
        gap.style.width =
          "calc((100% - var(--rl-name-w)) * " + (ui.gapTo - ui.gapFrom) / span + ")";
        gap.appendChild(el("span", "rl-gap-text", ui.gapNote));
        section.appendChild(gap);
      }
      lanes.appendChild(section);
    });

    chart.appendChild(lanes);
    scroll.appendChild(chart);
    wrap.appendChild(scroll);
    app.appendChild(wrap);

    function applyMode() {
      modeBtns.tenure.classList.toggle("is-on", !endMode);
      modeBtns.end.classList.toggle("is-on", endMode);
      modeBtns.tenure.setAttribute("aria-pressed", String(!endMode));
      modeBtns.end.setAttribute("aria-pressed", String(endMode));
      scroll.querySelectorAll(".rl-bar").forEach((bar) => {
        const et = bar.dataset.end;
        ui.endCategories.forEach((c) =>
          bar.classList.toggle("rl-end-" + c.kind, endMode && et === c.kind)
        );
      });
      buildLegend();
    }
    applyMode();

    const qp = new URLSearchParams(location.search);
    const person = qp.get("person");
    if (person) {
      const kindParam = qp.get("kind");
      const kinds = kindParam === "guest" || kindParam === "chief" ? [kindParam] : ["chief", "guest"];
      for (const k of kinds) {
        const p = (k === "guest" ? rl.guests : rl.chiefs).find((x) => x.name === person);
        if (!p) continue;
        const bar = [...scroll.querySelectorAll(".rl-lane-" + k + " .rl-bar")].find((b) =>
          b.getAttribute("aria-label").startsWith(person + " ")
        );
        if (bar) bar.scrollIntoView({ block: "center", inline: "center" });
        openCard(k, p, bar || null);
        break;
      }
    }
  }

  /* ---------- 史料检索：静态 materials.json 为材料正文单源，不依赖 AI API ---------- */

  function renderSearch() {
    const ui = data.searchUI;
    app.appendChild(renderPageHead(ui.headTitle, ui.headHint));

    const wrap = el("div", "container sr-wrap");
    const requestedSource = new URLSearchParams(location.search).get("source");
    const materialStatus = el("p", "sr-material-status content-note", ui.loading);
    materialStatus.setAttribute("role", "status");
    const retry = el("button", "sr-retry sr-btn", ui.retry);
    retry.type = "button";
    retry.hidden = true;
    retry.addEventListener("click", loadMaterials);
    const detail = el("section", "sr-material-detail");
    detail.hidden = true;
    detail.setAttribute("aria-label", ui.detailTitle);
    wrap.append(materialStatus, retry, detail);

    // 旧索引只提供检索别名；其史料正文、标题和出处永不作为展示或搜索来源。
    const aliases = new Map(SEARCH_INDEX.filter((e) => e.kind === "source").map((e) => {
      const figure = new URLSearchParams(e.target.split("?")[1]).get("figure");
      return [figure + "/" + e.id, e.keywords];
    }));
    const baseIndex = SEARCH_INDEX.filter((e) => e.kind !== "source").map((e) => {
      const event = e.kind === "timeline" && data.timeline.events.find((item) => item.id === e.id);
      return event ? { ...e, title: event.title, text: event.summary + event.detail.join(" ") } : e;
    });
    let searchIndex = baseIndex;
    let loading = false;

    function appendChatLink(parent, figureId, sourceId) {
      const figure = data.chatFigures.find((f) => f.id === figureId);
      if (!figure) return;
      const chat = el("a", "sr-chat-link", "向" + figure.name + "提问 · AI 人物对话（非史料）");
      let href = "chat.html?figure=" + encodeURIComponent(figure.id);
      if (typeof sourceId === "string" && /^[a-z]+\/c[1-9]\d*$/.test(sourceId)) {
        href += "&source=" + encodeURIComponent(sourceId);
      }
      chat.href = href;
      parent.appendChild(chat);
    }

    function showMaterial(material) {
      detail.replaceChildren();
      detail.hidden = false;
      if (!material) {
        detail.appendChild(el("p", "content-note", ui.missing));
        return;
      }
      detail.appendChild(el("h2", "section-title", material.title));
      detail.appendChild(el("p", "sr-kind", material.kind || "现代转述 · 待核"));
      detail.appendChild(el("p", "sr-material-text", material.text));
      const meta = el("dl", "sr-material-meta");
      [["材料 ID", material.id], ["出处", material.source], ["卷篇定位", material.locator], ["所据版本", material.edition], ["核验范围与限制", material.verification]].forEach(([label, value]) => {
        meta.appendChild(el("dt", "", label));
        meta.appendChild(el("dd", "", value || "尚未登记，待核对"));
      });
      detail.appendChild(meta);
      if (typeof material.url === "string" && /^https?:\/\//i.test(material.url)) {
        const external = el("a", "topic-next", "打开已记录的外部出处（网页不等于校勘本）");
        external.href = material.url;
        external.target = "_blank";
        external.rel = "noopener noreferrer";
        detail.appendChild(external);
      }
      appendChatLink(detail, material.figure, material.id);
      if (material.id) recordThreadEvidence("review:" + material.id);
      if (material.id === "zhangjuzheng/c4") detail.appendChild(buildTopicPath("search.html?source=zhangjuzheng%2Fc4"));
    }

    async function loadMaterials() {
      if (loading) return;
      loading = true;
      retry.hidden = true;
      materialStatus.textContent = ui.loading;
      try {
        const response = await fetch("materials.json");
        if (!response.ok) throw new Error("materials unavailable");
        const payload = await response.json();
        if (!payload || !Array.isArray(payload.sources) || !payload.sources.every((s) => s && typeof s.id === "string" && /^[a-z]+\/c\d+$/.test(s.id) && typeof s.title === "string" && typeof s.text === "string" && typeof s.source === "string")) throw new Error("invalid materials");
        const sources = payload.sources;
        if (new Set(sources.map((s) => s.id)).size !== sources.length) throw new Error("duplicate materials");
        searchIndex = sources.map((s) => ({
          ...s, kind: "source", contentKind: s.kind || "现代转述 · 待核",
          keywords: aliases.get(s.id) || [], target: "search.html?source=" + encodeURIComponent(s.id),
        })).concat(baseIndex);
        materialStatus.textContent = "已载入 " + sources.length + " 条静态材料 · 核验限制见详情；无需 AI 服务。";
        if (requestedSource !== null) showMaterial(sources.find((s) => s.id === requestedSource));
        run(input.value);
      } catch {
        materialStatus.textContent = ui.loadError;
        retry.hidden = false;
      } finally {
        loading = false;
      }
    }

    const form = el("form", "sr-form");
    const input = el("input", "sr-input");
    input.type = "search";
    input.placeholder = ui.placeholder;
    input.setAttribute("aria-label", ui.navTitle);
    const btn = el("button", "sr-btn", ui.searchBtn);
    btn.type = "submit";
    form.append(input, btn);
    wrap.appendChild(form);

    function hotRow(parent) {
      const hot = el("div", "sr-hot");
      hot.appendChild(el("span", "sr-hot-label", ui.hotLabel));
      ui.hot.forEach((w) => {
        const b = el("button", "sr-hot-word", w);
        b.type = "button";
        b.addEventListener("click", () => {
          input.value = w;
          run(w);
        });
        hot.appendChild(b);
      });
      parent.appendChild(hot);
    }
    hotRow(wrap);

    const status = el("p", "sr-status");
    const results = el("div", "sr-results");
    wrap.append(status, results);

    const books = el("section", "sr-books");
    const booksHead = el("div", "section-head");
    booksHead.appendChild(el("h2", "section-title", ui.booksTitle));
    booksHead.appendChild(el("p", "section-hint", ui.booksHint));
    books.appendChild(booksHead);
    const bookList = el("div", "sr-book-list");
    ui.books.forEach((b) => {
      const item = el("article", "sr-book");
      item.appendChild(el("h3", "sr-book-title", b.title));
      const meta = el("div", "sr-book-meta");
      meta.appendChild(el("span", "sr-book-author", b.author));
      meta.appendChild(el("span", "sr-book-level", b.level));
      item.appendChild(meta);
      const note = el("p", "sr-book-note");
      const pieces = b.note.split("ctext.org");
      pieces.forEach((piece, i) => {
        note.appendChild(document.createTextNode(piece));
        if (i < pieces.length - 1) {
          const link = el("a", "sr-book-link", "ctext.org");
          link.href = "https://ctext.org";
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          note.appendChild(link);
        }
      });
      item.appendChild(note);
      bookList.appendChild(item);
    });
    books.appendChild(bookList);
    wrap.appendChild(books);
    app.appendChild(wrap);

    function paintHit(node, text, q) {
      let rest = text;
      let at;
      while ((at = rest.indexOf(q)) >= 0) {
        node.appendChild(document.createTextNode(rest.slice(0, at)));
        node.appendChild(el("strong", "sr-hit", q));
        rest = rest.slice(at + q.length);
      }
      node.appendChild(document.createTextNode(rest));
    }

    function run(raw) {
      const q = raw.trim();
      results.replaceChildren();
      if (!q) {
        status.textContent = ui.emptyHint;
        return;
      }
      const hits = [];
      searchIndex.forEach((e, i) => {
        // 年份是事件标题的一部分：搜年份须命中对应时间线条目
        const tier =
          e.title.includes(q) || (e.year && e.year.includes(q))
            ? 0
            : e.keywords.some((k) => k.includes(q) || q.includes(k))
              ? 1
              : [e.text, e.source, e.locator, e.edition].some((value) => typeof value === "string" && value.includes(q))
                ? 2
                : -1;
        if (tier >= 0) hits.push({ e, i, tier });
      });
      hits.sort((a, b) => a.tier - b.tier || a.i - b.i);
      if (!hits.length) {
        status.textContent = ui.noResultTitle;
        hotRow(results);
        results.appendChild(el("p", "sr-empty-hint", ui.noResultHint));
        return;
      }
      status.textContent = ui.countPrefix + " " + hits.length + " " + ui.countSuffix;
      hits.forEach(({ e }) => {
        const card = el(e.kind === "source" ? "article" : "a", "sr-card");
        if (e.kind !== "source") card.href = e.target;
        card.appendChild(el("span", "sr-kind sr-kind-" + e.kind, e.kind === "source" ? "材料 · " + e.contentKind : ui.kindLabels[e.kind] + " · 编辑概述"));
        const title = el("h3", "sr-title");
        if (e.kind === "source") {
          const link = el("a", "sr-detail-link", e.title + " · " + ui.detailLink);
          link.href = e.target;
          title.appendChild(link);
        } else title.textContent = e.title;
        const markerKey = researchMarkerKey(e);
        if (markerKey && canFillResearchSlot(markerKey)) {
          const marker = el("span", "research-marker");
          marker.setAttribute("aria-label", data.researchUI.title);
          marker.setAttribute("role", "img");
          title.appendChild(marker);
        }
        card.appendChild(title);
        const sum = el("p", "sr-text");
        paintHit(sum, e.text, q);
        card.appendChild(sum);
        const src =
          e.kind === "timeline"
            ? e.source + " · " + e.year
            : e.kind === "relation"
              ? e.source + " · " + e.lord
              : e.source;
        card.appendChild(el("p", "sr-source", src));
        if (e.kind === "source") appendChatLink(card, e.figure, e.id);
        results.appendChild(card);
      });
    }

    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      run(input.value);
    });
    run("");
    loadMaterials();
  }

  /* ---------- 白话明史 · 长文阅读 ---------- */

  function renderChapter() {
    const ui = data.chapterUI;
    const ch = selectedChapter();
    const idx = data.chapters.indexOf(ch);
    recordThreadEvidence("chapter:" + ch.id);
    app.appendChild(renderPageHead(ui.series + " · " + ch.title, null));

    const wrap = el("div", "container ch-wrap");
    const read = el("div", "ch-read");
    const tabs = el("div", "ch-tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "章节切换");
    data.chapters.forEach((c, i) => {
      const isFinale = i === data.chapters.length - 1;
      const label = isFinale ? "终章 · " + c.title : "第" + chapterNum(i + 1) + "章 · " + c.title;
      const tab = el("a", "ch-tab" + (c === ch ? " is-current" : ""), label);
      tab.href = "chapter.html?ch=" + c.id;
      if (c === ch) tab.setAttribute("aria-current", "page");
      tabs.appendChild(tab);
    });
    read.appendChild(tabs);
    read.appendChild(el("p", "ch-intro", ch.intro));
    ch.sections.forEach((sec) => {
      const section = el("section", "ch-section");
      section.appendChild(el("h2", "ch-sec-title", sec.title));
      sec.paragraphs.forEach((p) => {
        if (/^“[^”]*”$/.test(p.trim())) {
          const quote = el("div", "ch-quote cw-paper");
          const mid = el("div", "cw-paper-mid");
          const inner = el("div", "cw-paper-in");
          inner.appendChild(el("p", "cw-paper-quote", p));
          mid.appendChild(inner);
          quote.appendChild(mid);
          section.appendChild(quote);
        } else {
          section.appendChild(el("p", "ch-p", p));
        }
      });
      if (sec.sources && sec.sources.length) {
        const slip = el("details", "ch-sources");
        slip.appendChild(el("summary", "ch-sources-summary", "本节史料（" + sec.sources.length + " 条）"));
        const list = el("div", "ch-sources-list");
        sec.sources.forEach((s) => {
          const card = el("div", "ch-slip");
          const mid = el("div", "ch-slip-mid");
          const inner = el("div", "ch-slip-in");
          inner.appendChild(el("h3", "ch-slip-title", s.title));
          inner.appendChild(el("p", "ch-slip-text", s.text));
          inner.appendChild(el("p", "ch-slip-from", "—— " + s.source));
          mid.appendChild(inner);
          card.appendChild(mid);
          list.appendChild(card);
        });
        slip.appendChild(list);
        section.appendChild(slip);
      }
      section.appendChild(el("p", "ch-source", ui.sourcePrefix + sec.sourceNote));
      read.appendChild(section);
    });
    const prev = data.chapters[idx - 1];
    const nextChapter = data.chapters[idx + 1];
    if (prev || nextChapter) {
      const chapterNav = el("div", "ch-chapter-nav");
      if (prev) {
        const a = el("a", "ch-chapter-link", "← 上一章：" + prev.title);
        a.href = "chapter.html?ch=" + prev.id;
        chapterNav.appendChild(a);
      }
      if (nextChapter) {
        const a = el("a", "ch-chapter-link", "下一章：" + nextChapter.title + " →");
        a.href = "chapter.html?ch=" + nextChapter.id;
        chapterNav.appendChild(a);
      }
      read.appendChild(chapterNav);
    }
    const next = el("section", "ch-next");
    next.appendChild(el("h2", "ch-sec-title", ui.nextTitle));
    ch.nextSteps.forEach((l) => {
      const a = el("a", "topic-next ch-next-link", l.label);
      a.href = l.href;
      if (/^qinli(-play)?\.html/.test(a.getAttribute("href"))) { a.target = "_blank"; a.rel = "noopener"; }
      next.appendChild(a);
    });
    read.appendChild(next);
    wrap.appendChild(read);
    app.appendChild(wrap);
  }

  /* ---------- 占位模块页 ---------- */

  function renderPlaceholder() {
    app.appendChild(renderPageHead(currentModule.title, currentModule.tagline));
    const wrap = el("div", "container placeholder-wrap");
    const box = el("div", "placeholder-box");
    box.appendChild(el("span", "placeholder-badge", data.placeholderBadge));
    box.appendChild(el("p", "placeholder-text", currentModule.placeholder));
    wrap.appendChild(box);
    app.appendChild(wrap);
  }

  /* ---------- 全站右侧自定义滚动条（BH） ---------- */

  function initSideScroll() {
    const bar = el("div", "side-scroll");
    bar.id = "side-scroll";
    bar.setAttribute("aria-hidden", "true");
    const thumb = el("div", "side-scroll-thumb");
    bar.appendChild(thumb);
    document.body.appendChild(bar);

    let tick = false;
    let dragging = false;
    let dragOffset = 0;

    function metrics() {
      const doc = document.documentElement;
      const trackH = bar.clientHeight;
      const viewH = window.innerHeight;
      const docH = doc.scrollHeight;
      return { trackH, viewH, docH, scrollable: docH > viewH + 1, thumbH: Math.max(40, Math.round((viewH / docH) * trackH)) };
    }
    function update() {
      tick = false;
      const m = metrics();
      bar.hidden = !m.scrollable;
      if (!m.scrollable) return;
      const maxScroll = m.docH - m.viewH;
      const ratio = maxScroll > 0 ? window.scrollY / maxScroll : 0;
      thumb.style.height = m.thumbH + "px";
      thumb.style.top = Math.round(ratio * (m.trackH - m.thumbH)) + "px";
    }
    function schedule() {
      if (tick) return;
      tick = true;
      requestAnimationFrame(update);
    }
    function scrollToRatio(r) {
      const m = metrics();
      window.scrollTo({ top: Math.max(0, Math.min(1, r)) * (m.docH - m.viewH), behavior: "instant" });
    }
    bar.addEventListener("pointerdown", (e) => {
      const m = metrics();
      if (!m.scrollable) return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      const y = e.clientY - bar.getBoundingClientRect().top;
      if (e.target === thumb) {
        dragOffset = y - thumb.offsetTop;
      } else {
        scrollToRatio((y - m.thumbH / 2) / (m.trackH - m.thumbH));
        dragOffset = m.thumbH / 2;
      }
      dragging = true;
      bar.classList.add("is-dragging");
    });
    bar.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const m = metrics();
      const y = e.clientY - bar.getBoundingClientRect().top - dragOffset;
      scrollToRatio(y / (m.trackH - m.thumbH));
    });
    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      bar.classList.remove("is-dragging");
      if (bar.hasPointerCapture(e.pointerId)) bar.releasePointerCapture(e.pointerId);
    }
    bar.addEventListener("pointerup", endDrag);
    bar.addEventListener("pointercancel", endDrag);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    if ("ResizeObserver" in window) new ResizeObserver(schedule).observe(document.body);
    update();
  }

  /* ---------- 组装 ---------- */

  if (page !== "qinli-play") renderNav();
  if (page === "index") renderIndex();
  else if (page === "timeline") renderTimeline();
  else if (page === "decision") renderDecisions();
  else if (page === "cards") renderCards();
  else if (page === "search") renderSearch();
  else if (page === "chapter") renderChapter();
  else if (page === "quiz") renderQuiz();
  else if (page === "profile") renderProfile();
  else if (page === "relations") renderRelations();
  else if (page === "chat") renderChat();
  else if (page === "qinli") renderQinli();
  else if (page === "qinli-play") renderQinliPlay();
  else renderPlaceholder();
  app.appendChild(renderFooter());
  if (!/browser-tests\.html$/.test(location.pathname)) initSideScroll();
})();