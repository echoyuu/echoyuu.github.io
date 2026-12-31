(function () {
  "use strict";

  const STAR_KEY = "lis_frontier_starred_ids_v1";
  const FEEDBACK_KEY = "lis_frontier_feedback_v1";
  const THEME_KEY = "lis_frontier_theme_v1";

  const state = {
    data: null,
    paperMap: new Map(),
    conceptMap: new Map(),
    methodMap: new Map(),
    view: "column",
    issueDate: "all",
    track: "all",
    topic: "all",
    concept: "all",
    method: "all",
    query: "",
    feedbackFilter: "all",
    hideOffTopic: false,
    expandAll: false,
    feedback: new Map(),
    expandedOffIds: new Set(),
    editingNoteId: null,
    graph: {
      mode: "all",
      concept: "all",
      selectedId: null,
      hoveredId: null,
      showLabels: true,
      positions: new Map(),
      initialized: false
    }
  };

  function loadFeedback() {
    state.feedback = new Map();
    try {
      const raw = JSON.parse(localStorage.getItem(FEEDBACK_KEY) || "{}");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        for (const [id, entry] of Object.entries(raw)) {
          if (entry && ["star", "fit", "off"].includes(entry.status)) {
            state.feedback.set(id, {
              status: entry.status,
              note: String(entry.note || "").trim(),
              updated_at: String(entry.updated_at || "")
            });
          }
        }
      }
    } catch {
      // ignore malformed feedback store
    }

    // Migrate legacy starred IDs into "star" if not already present
    try {
      const legacy = JSON.parse(localStorage.getItem(STAR_KEY) || "[]");
      if (Array.isArray(legacy)) {
        let migrated = false;
        for (const id of legacy) {
          if (id && !state.feedback.has(id)) {
            state.feedback.set(id, {
              status: "star",
              note: "",
              updated_at: new Date().toISOString()
            });
            migrated = true;
          }
        }
        if (migrated) saveFeedback();
      }
    } catch {
      // ignore
    }
  }

  function saveFeedback() {
    try {
      const obj = {};
      const starIds = [];
      for (const [id, entry] of state.feedback.entries()) {
        obj[id] = entry;
        if (entry.status === "star") starIds.push(id);
      }
      localStorage.setItem(FEEDBACK_KEY, JSON.stringify(obj));
      localStorage.setItem(STAR_KEY, JSON.stringify(starIds));
    } catch {
      // ignore storage errors
    }
  }

  function getFeedbackCounts() {
    let star = 0;
    let fit = 0;
    let off = 0;
    const validIds = state.paperMap;
    for (const [id, entry] of state.feedback.entries()) {
      if (validIds.size && !validIds.has(id)) continue;
      if (entry.status === "star") star += 1;
      else if (entry.status === "fit") fit += 1;
      else if (entry.status === "off") off += 1;
    }
    const total = star + fit + off;
    const unrated = Math.max(0, (state.data?.papers?.length || 0) - total);
    return { star, fit, off, total, unrated };
  }

  function setPaperFeedback(paperId, nextStatus) {
    const cur = state.feedback.get(paperId);
    if (cur && cur.status === nextStatus) {
      state.feedback.delete(paperId);
      state.expandedOffIds.delete(paperId);
      if (state.editingNoteId === paperId) state.editingNoteId = null;
      showToast("已取消本机标注");
    } else {
      const existingNote = cur?.note || "";
      state.feedback.set(paperId, {
        status: nextStatus,
        note: existingNote,
        updated_at: new Date().toISOString()
      });
      if (nextStatus === "off") {
        state.expandedOffIds.delete(paperId);
        showToast("已标为「✕ 偏题」，卡片已自动收起");
      } else if (nextStatus === "star") {
        state.expandedOffIds.delete(paperId);
        showToast("已标为「★ 精读」，加入本机精读夹");
      } else {
        state.expandedOffIds.delete(paperId);
        showToast("已标为「✓ 切题」");
      }
    }
    saveFeedback();
    updateFeedbackUI();
    renderPapers();
    if (state.view === "graph") {
      renderGraphInspector();
    }
  }

  function setPaperNote(paperId, noteText) {
    const clean = String(noteText || "").trim();
    const cur = state.feedback.get(paperId);
    if (!cur) return;
    state.feedback.set(paperId, {
      ...cur,
      note: clean,
      updated_at: new Date().toISOString()
    });
    state.editingNoteId = null;
    saveFeedback();
    renderPapers();
    showToast(clean ? "已保存本机备注" : "已清空备注");
  }

  function renderFeedbackGroupHtml(paperId, includeNoteBtn = true) {
    const fb = state.feedback.get(paperId);
    const status = fb?.status || "";
    const hasNote = Boolean(fb?.note);
    return `<div class="feedback-group" role="group" aria-label="本机研究方向反馈">
      <button class="fb-btn ${status === "star" ? "is-active" : ""}" data-fb-id="${esc(paperId)}" data-fb-status="star" title="非常契合且值得精读（加入精读夹）">★ 精读</button>
      <button class="fb-btn ${status === "fit" ? "is-active" : ""}" data-fb-id="${esc(paperId)}" data-fb-status="fit" title="方向对口，留档关注">✓ 切题</button>
      <button class="fb-btn ${status === "off" ? "is-active" : ""}" data-fb-id="${esc(paperId)}" data-fb-status="off" title="偏离研究方向（用于满月调优检索策略）">✕ 偏题</button>
      ${
        includeNoteBtn && status
          ? `<button class="fb-btn fb-note-trigger ${hasNote ? "has-note" : ""}" data-note-toggle="${esc(paperId)}" title="${hasNote ? "编辑本机备注" : "补充一句原因或想法（可选）"}">✎</button>`
          : ""
      }
    </div>`;
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const icon = document.getElementById("themeIcon");
    if (icon) icon.textContent = theme === "dark" ? "☀" : "◐";
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem(THEME_KEY);
    } catch {
      saved = null;
    }
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(saved || (prefersDark ? "dark" : "light"));
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-visible"), 2200);
  }

  function shortTopic(bucket) {
    const parts = String(bucket || "").split("｜");
    return parts.length > 1 ? parts[1] : bucket;
  }

  function shortNodeTitle(p) {
    const raw = String(p.zh_title || p.title || "")
      .replace(/^(面向|基于|借助|从|迈向|论|浅析)/, "")
      .replace(/[：:——].*$/, "")
      .trim();
    const text = raw.length >= 5 ? raw : String(p.zh_title || p.title || "");
    return text.length > 11 ? `${text.slice(0, 11)}…` : text;
  }

  function relationLabel(type) {
    if (type === "bilingual_bridge") return "中外呼应";
    if (type === "concept_cluster") return "概念共振";
    if (type === "method_echo") return "方法共鸣";
    return "同题脉络";
  }

  function relationTagClass(type) {
    if (type === "bilingual_bridge") return "rel-tag-bridge";
    if (type === "concept_cluster") return "rel-tag-concept";
    return "rel-tag-method";
  }

  function formatCitation(p) {
    const authors = (p.authors || []).join(", ");
    const year = String(p.publication_date || p.digest_date || "").slice(0, 4);
    const title = p.source_track === "cssci" ? p.zh_title : p.title;
    const ref = p.doi || p.cnki_url || "";
    return `${authors}${authors ? ". " : ""}${title}. ${p.journal}${year ? `, ${year}` : ""}${ref ? `. ${ref}` : ""}`;
  }

  function updateFeedbackUI() {
    const counts = getFeedbackCounts();
    const countEl = document.getElementById("starCount");
    const readingBtn = document.getElementById("readingListBtn");
    const hideOffBtn = document.getElementById("hideOffBtn");
    const exportBtn = document.getElementById("exportFeedbackBtn");
    const strip = document.getElementById("feedbackFilterStrip");

    if (countEl) countEl.textContent = String(counts.star);
    if (readingBtn) readingBtn.classList.toggle("is-active", state.feedbackFilter === "star");

    if (hideOffBtn) {
      hideOffBtn.hidden = counts.off === 0 || state.feedbackFilter === "off";
      hideOffBtn.classList.toggle("is-active", state.hideOffTopic);
      hideOffBtn.setAttribute("aria-pressed", String(state.hideOffTopic));
      hideOffBtn.textContent = state.hideOffTopic ? `已隐藏偏题 (${counts.off})` : `隐藏偏题 (${counts.off})`;
    }

    if (exportBtn) {
      exportBtn.hidden = counts.total === 0;
      exportBtn.textContent = `导出反馈复盘包 (${counts.total})`;
    }

    if (strip) {
      const pills = [
        { key: "all", label: "全部" },
        { key: "star", label: `★ 精读 (${counts.star})` },
        { key: "fit", label: `✓ 切题 (${counts.fit})` },
        { key: "off", label: `✕ 偏题 (${counts.off})` },
        { key: "unrated", label: `未标注 (${counts.unrated})` }
      ];
      strip.innerHTML = pills
        .map(
          (item) =>
            `<button class="fb-filter-pill ${state.feedbackFilter === item.key ? "is-active" : ""}" data-fb-filter="${item.key}">${item.label}</button>`
        )
        .join("");
      strip.querySelectorAll("[data-fb-filter]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.feedbackFilter = btn.dataset.fbFilter;
          if (state.feedbackFilter === "off") {
            state.hideOffTopic = false;
          }
          updateFeedbackUI();
          renderPapers();
        });
      });
    }
  }

  function setView(viewName) {
    state.view = viewName;
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.view === viewName);
    });
    document.querySelectorAll(".view-panel").forEach((panel) => {
      panel.classList.toggle("is-active", panel.id === `view-${viewName}`);
    });
    const hero = document.getElementById("heroSection");
    if (hero) hero.style.display = viewName === "column" ? "" : "none";

    if (viewName === "graph") {
      ensureGraphInitialized();
      renderGraphView();
    }
  }

  function jumpToPaperCard(paperId) {
    state.issueDate = "all";
    state.track = "all";
    state.topic = "all";
    state.concept = "all";
    state.method = "all";
    state.query = "";
    state.feedbackFilter = "all";
    state.hideOffTopic = false;
    state.expandedOffIds.add(paperId);
    const searchInput = document.getElementById("searchInput");
    if (searchInput) searchInput.value = "";
    const clearBtn = document.getElementById("clearSearchBtn");
    if (clearBtn) clearBtn.hidden = true;
    updateTrackButtons();
    updateFeedbackUI();
    renderIssueStrip();
    renderTopicPills();
    renderPapers();
    setView("column");
    requestAnimationFrame(() => {
      const card = document.getElementById(`paper-${paperId}`);
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
        card.classList.remove("is-pulse");
        void card.offsetWidth;
        card.classList.add("is-pulse");
      }
    });
  }

  function openPaperInGraph(paperId) {
    state.graph.mode = "all";
    state.graph.concept = "all";
    state.graph.selectedId = paperId;
    setView("graph");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function filterColumnByConcept(conceptId) {
    state.concept = state.concept === conceptId ? "all" : conceptId;
    state.issueDate = "all";
    setView("column");
    renderIssueStrip();
    renderPapers();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function filterColumnByMethod(methodId) {
    state.method = state.method === methodId ? "all" : methodId;
    state.issueDate = "all";
    setView("column");
    renderIssueStrip();
    renderPapers();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ==================== Profile & Hero ==================== */
  function renderProfileAndStats() {
    const { profile, stats, relations } = state.data;
    document.title = profile.site_title || "Echo Yu · 学术坐标系";

    const initials = String(profile.owner_name || "EY")
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    const mark = document.getElementById("brandInitials");
    if (mark) mark.textContent = initials || "EY";

    document.getElementById("brandName").textContent = profile.owner_name || "Echo Yu";
    document.getElementById("brandSub").textContent = profile.column_name || "学术坐标系";
    document.getElementById("heroTitle").textContent = profile.site_title || "Echo Yu · 学术坐标系";
    document.getElementById("heroBio").textContent = profile.column_tagline || profile.bio || "";

    const updatedEl = document.getElementById("heroUpdated");
    if (updatedEl) {
      updatedEl.textContent = stats.latest_digest_date
        ? `最近同步 ${stats.latest_digest_date} · 每日 09:00 自动更新`
        : "每日 09:00 自动更新";
    }

    const topicMapping = state.data.topic_order || [];
    const tagsWrap = document.getElementById("interestTags");
    tagsWrap.innerHTML = (profile.research_interests || [])
      .map((tag, idx) => {
        const mapped = topicMapping[idx] || "";
        return `<button class="interest-tag" data-jump-topic="${esc(mapped)}">${esc(tag)}</button>`;
      })
      .join("");

    tagsWrap.querySelectorAll(".interest-tag").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.jumpTopic;
        if (target) {
          state.topic = state.topic === target ? "all" : target;
          state.issueDate = "all";
          renderTopicPills();
          renderIssueStrip();
          renderPapers();
        }
      });
    });

    const edgeCount = relations?.stats?.edge_count ?? 0;
    const bridgeCount = relations?.bilingual_bridges?.length ?? 0;

    document.getElementById("heroStats").innerHTML = `
      <div class="stat-box"><span class="stat-num">${stats.total_papers}</span><span class="stat-label">累计归档文献</span></div>
      <div class="stat-box"><span class="stat-num">${stats.journal_count}</span><span class="stat-label">覆盖核心期刊</span></div>
      <div class="stat-box"><span class="stat-num">${edgeCount}</span><span class="stat-label">自动识别关联</span></div>
      <div class="stat-box is-gold"><span class="stat-num">${bridgeCount}</span><span class="stat-label">中外呼应精选</span></div>
    `;

    const total = Math.max(1, stats.total_papers);
    const cnPct = Math.round((stats.cssci_count / total) * 100);
    const enPct = 100 - cnPct;
    document.getElementById("heroTrackBalance").innerHTML = `
      <div class="balance-head">
        <span><strong style="color:var(--cssci)">中文 CSSCI</strong> ${stats.cssci_count} 篇 (${cnPct}%)</span>
        <span><strong style="color:var(--overseas)">海外 Q1</strong> ${stats.overseas_count} 篇 (${enPct}%)</span>
      </div>
      <div class="balance-bar">
        <span class="balance-cssci" style="width:${cnPct}%"></span>
        <span class="balance-overseas" style="width:${enPct}%"></span>
      </div>
    `;

    const backfillHint = document.getElementById("backfillHint");
    if (backfillHint) {
      backfillHint.textContent = stats.overseas_backfill_month
        ? `共 ${stats.issue_count} 期 ｜ 海外回溯至 ${stats.overseas_backfill_month}`
        : `共 ${stats.issue_count} 期`;
    }

    document.getElementById("footerCopy").textContent =
      `© ${new Date().getFullYear()} ${profile.owner_name || "Echo Yu"} · ${profile.column_name || "学术坐标系"}`;
  }

  /* ==================== View 1: Column ==================== */
  function renderIssueStrip() {
    const strip = document.getElementById("issueStrip");
    const issues = state.data.issues || [];
    const pills = [
      `<button class="issue-pill ${state.issueDate === "all" ? "is-active" : ""}" data-date="all">全部期次（${state.data.stats.total_papers}）</button>`
    ];
    for (const iss of issues) {
      const label = iss.digest_date.slice(5);
      pills.push(
        `<button class="issue-pill ${state.issueDate === iss.digest_date ? "is-active" : ""}" data-date="${esc(iss.digest_date)}">${esc(label)} · ${iss.paper_count}篇</button>`
      );
    }
    strip.innerHTML = pills.join("");
    strip.querySelectorAll(".issue-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.issueDate = btn.dataset.date;
        renderIssueStrip();
        renderPapers();
      });
    });
  }

  function renderTopicPills() {
    const wrap = document.getElementById("topicPills");
    const order = state.data.topic_order || [];
    const counts = state.data.stats.topic_counts || {};
    const html = [
      `<button class="topic-pill ${state.topic === "all" ? "is-active" : ""}" data-topic="all">全部专题</button>`
    ];
    for (const t of order) {
      const c = counts[t] || 0;
      html.push(
        `<button class="topic-pill ${state.topic === t ? "is-active" : ""}" data-topic="${esc(t)}">${esc(shortTopic(t))}（${c}）</button>`
      );
    }
    wrap.innerHTML = html.join("");
    wrap.querySelectorAll(".topic-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.topic = btn.dataset.topic;
        renderTopicPills();
        renderPapers();
      });
    });
  }

  function renderActiveFilterBar() {
    const bar = document.getElementById("activeFilterBar");
    const chips = [];
    if (state.concept !== "all") {
      const c = state.conceptMap.get(state.concept);
      chips.push(
        `<span class="active-tag">概念轴：${esc(c ? c.label : state.concept)} <button data-clear-filter="concept" aria-label="清除概念筛选">×</button></span>`
      );
    }
    if (state.method !== "all") {
      const m = state.methodMap.get(state.method);
      chips.push(
        `<span class="active-tag">方法轴：${esc(m ? m.label : state.method)} <button data-clear-filter="method" aria-label="清除方法筛选">×</button></span>`
      );
    }
    if (!chips.length) {
      bar.hidden = true;
      bar.innerHTML = "";
      return;
    }
    bar.hidden = false;
    bar.innerHTML = `<span>当前叠加筛选：</span>${chips.join("")}`;
    bar.querySelectorAll("[data-clear-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.clearFilter === "concept") state.concept = "all";
        if (btn.dataset.clearFilter === "method") state.method = "all";
        renderPapers();
      });
    });
  }

  function getFilteredPapers() {
    const q = state.query.trim().toLowerCase();
    return (state.data.papers || []).filter((p) => {
      if (state.issueDate !== "all" && p.digest_date !== state.issueDate) return false;
      if (state.track !== "all" && p.source_track !== state.track) return false;
      if (state.topic !== "all" && p.topic_bucket !== state.topic) return false;
      if (state.concept !== "all" && !(p.concepts || []).includes(state.concept)) return false;
      if (state.method !== "all" && !(p.methods || []).includes(state.method)) return false;

      const fbStatus = state.feedback.get(p.id)?.status || "";
      if (state.feedbackFilter === "star" && fbStatus !== "star") return false;
      if (state.feedbackFilter === "fit" && fbStatus !== "fit") return false;
      if (state.feedbackFilter === "off" && fbStatus !== "off") return false;
      if (state.feedbackFilter === "unrated" && fbStatus !== "") return false;
      if (state.hideOffTopic && state.feedbackFilter !== "off" && fbStatus === "off") return false;

      if (q) {
        const conceptNames = (p.concepts || []).map((id) => state.conceptMap.get(id)?.label || "").join(" ");
        const methodNames = (p.methods || []).map((id) => state.methodMap.get(id)?.label || "").join(" ");
        const noteText = state.feedback.get(p.id)?.note || "";
        const hay = [
          p.zh_title,
          p.title,
          p.journal,
          (p.authors || []).join(" "),
          (p.institutions || []).join(" "),
          (p.keywords || []).join(" "),
          conceptNames,
          methodNames,
          noteText,
          p.one_sentence_tldr,
          p.takeaway,
          p.zh_abstract,
          p.abstract,
          (p.highlights || []).map((h) => `${h.label} ${h.detail}`).join(" ")
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderPapers() {
    renderActiveFilterBar();
    const listEl = document.getElementById("paperList");
    const countEl = document.getElementById("resultsCount");
    const bannerEl = document.getElementById("issueBanner");
    const closingEl = document.getElementById("issueClosing");

    const activeIssue =
      state.issueDate !== "all"
        ? (state.data.issues || []).find((i) => i.digest_date === state.issueDate)
        : null;

    const cleanIssueView =
      activeIssue &&
      !state.query &&
      state.track === "all" &&
      state.topic === "all" &&
      state.concept === "all" &&
      state.method === "all" &&
      state.feedbackFilter === "all";

    if (cleanIssueView) {
      bannerEl.hidden = false;
      bannerEl.innerHTML = `
        <h2>${esc(activeIssue.title)}</h2>
        ${activeIssue.opening_lead ? `<p>${esc(activeIssue.opening_lead)}</p>` : ""}
      `;
      if (activeIssue.closing_note) {
        closingEl.hidden = false;
        closingEl.innerHTML = `<strong>方法与选题观察：</strong>${esc(activeIssue.closing_note)}`;
      } else {
        closingEl.hidden = true;
      }
    } else {
      bannerEl.hidden = true;
      closingEl.hidden = true;
    }

    const items = getFilteredPapers();
    countEl.textContent = `当前显示 ${items.length} / ${state.data.stats.total_papers} 篇文献`;

    if (items.length === 0) {
      listEl.innerHTML = `<div class="empty-state">未找到符合当前筛选条件的文献，请尝试清空搜索词或重置筛选标签。</div>`;
      return;
    }

    listEl.innerHTML = items
      .map((p) => {
        const isCssci = p.source_track === "cssci";
        const fb = state.feedback.get(p.id);
        const fbStatus = fb?.status || "";
        const fbNote = fb?.note || "";
        const isEditingNote = state.editingNoteId === p.id;
        const isCollapsedOff = fbStatus === "off" && !state.expandedOffIds.has(p.id) && !isEditingNote;

        const primaryTitle = isCssci ? p.zh_title : p.zh_title || p.title;
        const secondaryTitle = !isCssci && p.title && p.title !== primaryTitle ? p.title : "";
        const authorsStr = (p.authors || []).join("、");
        const instStr = (p.institutions || []).length ? `（${p.institutions.join("；")}）` : "";
        const absLabel = isCssci ? "完整中文摘要原文（知网核验）" : "完整中文摘要精译（点击展开）";
        const absBody = isCssci ? p.abstract || p.zh_abstract : p.zh_abstract || p.abstract;
        const primaryUrl = isCssci
          ? p.cnki_url || (p.doi ? `https://doi.org/${p.doi.replace(/^https?:\/\/doi\.org\//i, "")}` : "")
          : p.doi;
        const linkText = isCssci ? "知网题录 ↗" : "DOI 原文 ↗";

        const noteBarHtml = isEditingNote
          ? `<div class="fb-note-bar">
              <div class="fb-note-editor">
                <input class="fb-note-input" type="text" data-note-input="${esc(p.id)}" value="${esc(fbNote)}" placeholder="可选：记一句原因或想法（如：偏公共文化运营 / 可放综述引言）" />
                <button class="mini-btn" data-note-save="${esc(p.id)}">保存</button>
                <button class="mini-btn" data-note-cancel="${esc(p.id)}">取消</button>
              </div>
            </div>`
          : fbNote
            ? `<div class="fb-note-bar">
                <span class="fb-note-text">✎ <strong>本机备注：</strong>${esc(fbNote)}</span>
                <button class="mini-btn" data-note-toggle="${esc(p.id)}">编辑</button>
              </div>`
            : "";

        if (isCollapsedOff) {
          return `
          <article class="paper-card is-off-topic" id="paper-${esc(p.id)}">
            <div class="card-top">
              <div class="badge-row">
                <span class="badge ${isCssci ? "badge-cssci" : "badge-overseas"}">${isCssci ? "中文 CSSCI" : "海外 Q1"}</span>
                <span class="badge badge-topic">${esc(p.topic_bucket)}</span>
                <span class="badge-date">发表 ${esc(p.publication_date || "-")} · 归档 ${esc(p.digest_date || "-")}</span>
              </div>
              ${renderFeedbackGroupHtml(p.id, true)}
            </div>
            <h3 class="paper-title">${esc(primaryTitle)}</h3>
            <div class="paper-meta">
              <span class="paper-journal">${esc(p.journal)}<span style="font-weight:400;color:var(--text-muted)">（${esc(p.journal_tier)}）</span></span>
              ${authorsStr ? `<span>${esc(authorsStr)}</span>` : ""}
            </div>
            <div class="off-collapsed-bar">
              <span>已标为偏离研究方向（已记入本机调优样本）${fbNote ? ` · <span class="off-collapsed-note">“${esc(fbNote)}”</span>` : ""}</span>
              <button class="mini-btn" data-toggle-off-expand="${esc(p.id)}">展开详情</button>
            </div>
          </article>`;
        }

        const conceptChipsHtml = (p.concepts || [])
          .map((cid) => {
            const c = state.conceptMap.get(cid);
            if (!c) return "";
            return `<button class="concept-chip" data-filter-concept="${esc(cid)}" title="按该概念轴筛选">${esc(c.short)}</button>`;
          })
          .join("");

        const methodChipsHtml = (p.methods || [])
          .map((mid) => {
            const m = state.methodMap.get(mid);
            if (!m) return "";
            return `<button class="method-chip" data-filter-method="${esc(mid)}" title="按该研究方法筛选">${esc(m.label)}</button>`;
          })
          .join("");

        const highlightsHtml = (p.highlights || [])
          .map(
            (h, idx) =>
              `<li><span class="hl-num">${String(idx + 1).padStart(2, "0")}</span><span><strong>${esc(h.label)}：</strong>${esc(h.detail)}</span></li>`
          )
          .join("");

        const relatedList = (p.related || []).slice(0, 3).filter((r) => state.paperMap.has(r.id));
        const relatedHtml = relatedList.length
          ? `<div class="related-strip">
              <div class="related-strip-head">
                <span>关联脉络 · 与本文最相关的 ${relatedList.length} 篇文献</span>
                <button class="related-graph-link" data-open-graph="${esc(p.id)}">在关系图谱中查看 →</button>
              </div>
              <div class="related-items">
                ${relatedList
                  .map((r) => {
                    const peer = state.paperMap.get(r.id);
                    const peerTrack = peer.source_track === "cssci" ? "cssci" : "overseas";
                    return `<button class="related-item-btn ${r.is_bilingual_bridge ? "is-bridge" : ""}" data-jump-paper="${esc(peer.id)}">
                      <div class="related-item-top">
                        <span class="rel-track-dot ${peerTrack}"></span>
                        <span class="rel-tag ${relationTagClass(r.relation_type)}">${relationLabel(r.relation_type)}</span>
                        <span style="color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(peer.journal)}</span>
                      </div>
                      <div class="related-item-title">${esc(peer.zh_title || peer.title)}</div>
                      <div class="related-item-reason">${esc(r.reason)}</div>
                    </button>`;
                  })
                  .join("")}
              </div>
            </div>`
          : "";

        const kwHtml = (p.keywords || [])
          .slice(0, 6)
          .map((k) => `<button class="kw-chip" data-search-kw="${esc(k)}">#${esc(k)}</button>`)
          .join("");

        return `
        <article class="paper-card ${isCssci ? "is-cssci" : "is-overseas"}" id="paper-${esc(p.id)}">
          <div class="card-top">
            <div class="badge-row">
              <span class="badge ${isCssci ? "badge-cssci" : "badge-overseas"}">${isCssci ? "中文 CSSCI" : "海外 Q1"}</span>
              <span class="badge badge-topic">${esc(p.topic_bucket)}</span>
              <span class="badge-date">发表 ${esc(p.publication_date || "-")} · 归档 ${esc(p.digest_date || "-")}</span>
              ${fbStatus === "off" ? `<button class="mini-btn" data-toggle-off-expand="${esc(p.id)}">收起偏题卡片</button>` : ""}
            </div>
            ${renderFeedbackGroupHtml(p.id, true)}
          </div>

          <h3 class="paper-title">${esc(primaryTitle)}</h3>
          ${secondaryTitle ? `<p class="paper-subtitle">${esc(secondaryTitle)}</p>` : ""}

          <div class="paper-meta">
            <span class="paper-journal">${esc(p.journal)}<span style="font-weight:400;color:var(--text-muted)">（${esc(p.journal_tier)}）</span></span>
            ${authorsStr ? `<span>${esc(authorsStr)}${esc(instStr)}</span>` : ""}
          </div>

          ${noteBarHtml}

          ${conceptChipsHtml || methodChipsHtml ? `<div class="concept-row">${conceptChipsHtml}${methodChipsHtml}</div>` : ""}

          ${p.one_sentence_tldr ? `<div class="tldr-box"><strong>30 秒核心结论：</strong>${esc(p.one_sentence_tldr)}</div>` : ""}

          ${highlightsHtml ? `<ol class="highlights-list">${highlightsHtml}</ol>` : ""}

          ${p.takeaway ? `<div class="takeaway-box"><strong>可借鉴启示：</strong>${esc(p.takeaway)}</div>` : ""}

          ${
            absBody
              ? `<details class="abstract-details" ${state.expandAll ? "open" : ""}>
                  <summary>${esc(absLabel)}</summary>
                  <p class="abstract-text">${esc(absBody)}</p>
                  ${
                    !isCssci && p.abstract
                      ? `<details class="abstract-details" style="border-top:none;padding-top:6px;">
                          <summary style="font-weight:500;color:var(--text-muted);">查看英文原始摘要</summary>
                          <div class="en-abstract-box">${esc(p.abstract)}</div>
                        </details>`
                      : ""
                  }
                </details>`
              : ""
          }

          ${relatedHtml}

          <div class="card-footer">
            <div class="kw-list">${kwHtml}</div>
            <div class="card-links">
              <button class="action-link" data-cite-id="${esc(p.id)}">复制题录</button>
              ${primaryUrl ? `<a class="action-link" href="${esc(primaryUrl)}" target="_blank" rel="noopener noreferrer">${linkText}</a>` : ""}
            </div>
          </div>
        </article>`;
      })
      .join("");

    listEl.querySelectorAll("[data-fb-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setPaperFeedback(btn.dataset.fbId, btn.dataset.fbStatus);
      });
    });

    listEl.querySelectorAll("[data-toggle-off-expand]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.toggleOffExpand;
        if (state.expandedOffIds.has(id)) state.expandedOffIds.delete(id);
        else state.expandedOffIds.add(id);
        renderPapers();
      });
    });

    listEl.querySelectorAll("[data-note-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.noteToggle;
        state.editingNoteId = state.editingNoteId === id ? null : id;
        renderPapers();
        if (state.editingNoteId === id) {
          requestAnimationFrame(() => {
            const input = listEl.querySelector(`[data-note-input="${CSS.escape(id)}"]`);
            if (input) input.focus();
          });
        }
      });
    });

    listEl.querySelectorAll("[data-note-save]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.noteSave;
        const input = listEl.querySelector(`[data-note-input="${CSS.escape(id)}"]`);
        setPaperNote(id, input ? input.value : "");
      });
    });

    listEl.querySelectorAll("[data-note-cancel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.editingNoteId = null;
        renderPapers();
      });
    });

    listEl.querySelectorAll("[data-note-input]").forEach((input) => {
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          setPaperNote(input.dataset.noteInput, input.value);
        } else if (ev.key === "Escape") {
          state.editingNoteId = null;
          renderPapers();
        }
      });
    });

    listEl.querySelectorAll("[data-cite-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const paper = state.paperMap.get(btn.dataset.citeId);
        if (!paper) return;
        try {
          await navigator.clipboard.writeText(formatCitation(paper));
          showToast("已复制规范题录");
        } catch {
          showToast("复制失败，请手动选中复制");
        }
      });
    });

    listEl.querySelectorAll("[data-jump-paper]").forEach((btn) => {
      btn.addEventListener("click", () => jumpToPaperCard(btn.dataset.jumpPaper));
    });

    listEl.querySelectorAll("[data-open-graph]").forEach((btn) => {
      btn.addEventListener("click", () => openPaperInGraph(btn.dataset.openGraph));
    });

    listEl.querySelectorAll("[data-filter-concept]").forEach((btn) => {
      btn.addEventListener("click", () => filterColumnByConcept(btn.dataset.filterConcept));
    });

    listEl.querySelectorAll("[data-filter-method]").forEach((btn) => {
      btn.addEventListener("click", () => filterColumnByMethod(btn.dataset.filterMethod));
    });

    listEl.querySelectorAll("[data-search-kw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kw = btn.dataset.searchKw;
        state.query = kw;
        const input = document.getElementById("searchInput");
        if (input) input.value = kw;
        const clearBtn = document.getElementById("clearSearchBtn");
        if (clearBtn) clearBtn.hidden = false;
        renderPapers();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  /* ==================== View 2: Interactive SVG Relation Graph ==================== */
  function hashSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967295;
  }

  function quadrantAnchor(topicBucket) {
    const W = 820;
    const H = 560;
    if (topicBucket.startsWith("专题A")) return { x: W * 0.27, y: H * 0.28 };
    if (topicBucket.startsWith("专题B")) return { x: W * 0.73, y: H * 0.28 };
    if (topicBucket.startsWith("专题C")) return { x: W * 0.27, y: H * 0.73 };
    if (topicBucket.startsWith("专题D")) return { x: W * 0.73, y: H * 0.73 };
    return { x: W * 0.5, y: H * 0.52 };
  }

  function computeDeterministicLayout() {
    const W = 820;
    const H = 560;
    const PAD_X = 76;
    const PAD_Y = 58;
    const papers = state.data.papers || [];
    const edges = state.data.relations?.edges || [];

    const nodes = papers.map((p, idx) => {
      const anchor = quadrantAnchor(p.topic_bucket || "");
      const angle = hashSeed(p.id + "a") * Math.PI * 2;
      const rad = 32 + hashSeed(p.id + "r") * 78;
      return {
        id: p.id,
        idx,
        anchor,
        x: Math.min(W - PAD_X, Math.max(PAD_X, anchor.x + Math.cos(angle) * rad)),
        y: Math.min(H - PAD_Y, Math.max(PAD_Y, anchor.y + Math.sin(angle) * rad)),
        vx: 0,
        vy: 0
      };
    });

    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    // Deterministic force-directed simulation seeded by topic quadrants
    for (let iter = 0; iter < 180; iter += 1) {
      const alpha = 1 - iter / 180;

      // Pairwise repulsion so nodes and labels have generous breathing room
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i];
          const b = nodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dist = Math.hypot(dx, dy) || 0.01;
          const minDist = 86;
          if (dist < minDist * 1.9) {
            const force = ((minDist * minDist) / (dist * dist)) * 0.42 * alpha;
            const fx = (dx / dist) * force;
            const fy = (dy / dist) * force;
            a.vx -= fx;
            a.vy -= fy;
            b.vx += fx;
            b.vy += fy;
          }
        }
      }

      // Spring attraction along strong edges
      for (const e of edges) {
        const a = nodeById.get(e.source);
        const b = nodeById.get(e.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const ideal = e.is_bilingual_bridge ? 135 : 112;
        const strength = Math.min(0.06, 0.014 + e.score * 0.0045) * alpha;
        const delta = (dist - ideal) * strength;
        const fx = (dx / dist) * delta;
        const fy = (dy / dist) * delta;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }

      // Gentle pull toward thematic quadrant anchor
      for (const n of nodes) {
        n.vx += (n.anchor.x - n.x) * 0.022 * alpha;
        n.vy += (n.anchor.y - n.y) * 0.022 * alpha;
        n.x += n.vx * 0.55;
        n.y += n.vy * 0.55;
        n.vx *= 0.72;
        n.vy *= 0.72;
        n.x = Math.min(W - PAD_X, Math.max(PAD_X, n.x));
        n.y = Math.min(H - PAD_Y, Math.max(PAD_Y, n.y));
      }
    }

    // Label-aware collision separation pass to prevent text overlap
    const BOX_W = 114;
    const BOX_H = 42;
    for (let pass = 0; pass < 45; pass += 1) {
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const overlapX = BOX_W - Math.abs(dx);
          const overlapY = BOX_H - Math.abs(dy);
          if (overlapX > 0 && overlapY > 0) {
            if (overlapY < overlapX) {
              const pushY = (overlapY / 2 + 1) * (dy >= 0 ? 1 : -1);
              a.y -= pushY;
              b.y += pushY;
            } else {
              const pushX = (overlapX / 2 + 1) * (dx >= 0 ? 1 : -1);
              a.x -= pushX;
              b.x += pushX;
            }
          }
          const dist = Math.hypot(b.x - a.x, b.y - a.y) || 0.01;
          if (dist < 68) {
            const push = (68 - dist) / 2;
            const ux = (b.x - a.x) / dist;
            const uy = (b.y - a.y) / dist;
            a.x -= ux * push;
            a.y -= uy * push;
            b.x += ux * push;
            b.y += uy * push;
          }
        }
      }
      for (const n of nodes) {
        n.x = Math.min(W - PAD_X, Math.max(PAD_X, n.x));
        n.y = Math.min(H - PAD_Y, Math.max(PAD_Y, n.y));
      }
    }

    state.graph.positions.clear();
    for (const n of nodes) {
      state.graph.positions.set(n.id, { x: n.x, y: n.y });
    }
  }

  function ensureGraphInitialized() {
    if (state.graph.initialized) return;
    computeDeterministicLayout();
    const papers = state.data.papers || [];
    state.graph.showLabels = papers.length <= 42;
    const labelBtn = document.getElementById("toggleGraphLabelsBtn");
    if (labelBtn) {
      labelBtn.classList.toggle("is-active", state.graph.showLabels);
      labelBtn.setAttribute("aria-pressed", String(state.graph.showLabels));
    }

    // Default-select the highest-connectivity bilingual hub paper so the inspector is immediately alive
    if (!state.graph.selectedId && papers.length) {
      const bridges = state.data.relations?.bilingual_bridges || [];
      if (bridges.length) {
        state.graph.selectedId = bridges[0].source;
      } else {
        state.graph.selectedId = papers[0].id;
      }
    }
    state.graph.initialized = true;
  }

  function getActiveGraphEdges() {
    const allEdges = state.data.relations?.edges || [];
    return allEdges.filter((e) => {
      if (state.graph.mode === "bilingual" && !e.is_bilingual_bridge) return false;
      if (state.graph.mode === "method" && !(e.shared_methods && e.shared_methods.length > 0)) return false;
      if (state.graph.concept !== "all") {
        const a = state.paperMap.get(e.source);
        const b = state.paperMap.get(e.target);
        const hitA = (a?.concepts || []).includes(state.graph.concept);
        const hitB = (b?.concepts || []).includes(state.graph.concept);
        if (!hitA || !hitB) return false;
      }
      return true;
    });
  }

  function renderGraphConceptStrip() {
    const wrap = document.getElementById("graphConceptStrip");
    const catalog = state.data.relations?.concept_catalog || [];
    const pills = [
      `<button class="graph-concept-pill ${state.graph.concept === "all" ? "is-active" : ""}" data-gconcept="all">全部概念轴</button>`
    ];
    for (const c of catalog) {
      pills.push(
        `<button class="graph-concept-pill ${state.graph.concept === c.id ? "is-active" : ""}" data-gconcept="${esc(c.id)}">${esc(c.short)}（${c.total}）</button>`
      );
    }
    wrap.innerHTML = pills.join("");
    wrap.querySelectorAll("[data-gconcept]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.graph.concept = btn.dataset.gconcept;
        renderGraphConceptStrip();
        renderRelationSvg();
      });
    });
  }

  function renderGraphSummaryPills() {
    const wrap = document.getElementById("graphSummaryPills");
    const rStats = state.data.relations?.stats || {};
    wrap.innerHTML = `
      <span class="summary-pill">节点 <strong>${state.data.papers.length}</strong></span>
      <span class="summary-pill">关联边 <strong>${rStats.edge_count || 0}</strong></span>
      <span class="summary-pill is-gold">中外呼应 <strong>${rStats.bilingual_bridge_count || 0}</strong></span>
      <span class="summary-pill">概念轴 <strong>${rStats.active_concepts || 0}</strong></span>
    `;
  }

  function renderRelationSvg() {
    const svg = document.getElementById("relationSvg");
    const tooltip = document.getElementById("graphTooltip");
    const papers = state.data.papers || [];
    const edges = getActiveGraphEdges();
    const degree = new Map();
    for (const e of edges) {
      degree.set(e.source, (degree.get(e.source) || 0) + 1);
      degree.set(e.target, (degree.get(e.target) || 0) + 1);
    }

    const focusId = state.graph.hoveredId || state.graph.selectedId;
    const neighborSet = new Set();
    if (focusId) {
      neighborSet.add(focusId);
      for (const e of edges) {
        if (e.source === focusId) neighborSet.add(e.target);
        if (e.target === focusId) neighborSet.add(e.source);
      }
    }

    const conceptFilter = state.graph.concept;
    const bgHtml = `
      <g class="bg-coordinates">
        <line class="quadrant-axis" x1="410" y1="22" x2="410" y2="538" />
        <line class="quadrant-axis" x1="22" y1="280" x2="798" y2="280" />
        <circle class="quadrant-ring" cx="410" cy="280" r="140" />
        <circle class="quadrant-ring" cx="410" cy="280" r="245" />
        <text class="quadrant-label" x="28" y="34">专题 A · 智能体与学科服务</text>
        <text class="quadrant-label" x="792" y="34" text-anchor="end">专题 B · 学术评价与科研诚信</text>
        <text class="quadrant-label" x="28" y="544">专题 C · AI素养与信息行为</text>
        <text class="quadrant-label" x="792" y="544" text-anchor="end">专题 D · 开放科学与知识组织</text>
      </g>
    `;

    const edgesHtml = edges
      .map((e, idx) => {
        const a = state.graph.positions.get(e.source);
        const b = state.graph.positions.get(e.target);
        if (!a || !b) return "";
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const bend = idx % 2 === 0 ? 0.12 : -0.12;
        const cx = mx - dy * bend;
        const cy = my + dx * bend;
        const isHit = focusId && (e.source === focusId || e.target === focusId);
        const isDim = focusId && !isHit;
        const strokeW = e.is_bilingual_bridge ? (isHit ? 2.8 : 1.9) : isHit ? 2.2 : 1.3;
        return `<path class="graph-edge type-${esc(e.relation_type)} ${isHit ? "is-highlight" : ""} ${isDim ? "is-dim" : ""}" d="M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}" stroke-width="${strokeW}" data-edge-idx="${idx}" />`;
      })
      .join("");

    const nodesHtml = papers
      .map((p) => {
        const pos = state.graph.positions.get(p.id);
        if (!pos) return "";
        const deg = degree.get(p.id) || 0;
        const r = Math.min(14.5, 8.5 + deg * 0.9);
        const isSelected = state.graph.selectedId === p.id;
        const matchesConcept = conceptFilter === "all" || (p.concepts || []).includes(conceptFilter);
        const matchesMode =
          state.graph.mode === "all" || deg > 0 || isSelected;
        const isDimByFocus = focusId && !neighborSet.has(p.id);
        const isDim = !matchesConcept || !matchesMode || isDimByFocus;
        const trackCls = p.source_track === "cssci" ? "cssci" : "overseas";
        const showThisLabel = state.graph.showLabels || isSelected || (focusId && neighborSet.has(p.id));

        return `<g class="graph-node ${isSelected ? "is-selected" : ""} ${isDim ? "is-dim" : ""}" data-node-id="${esc(p.id)}" transform="translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)})">
          <circle class="node-halo" r="${(r + 5).toFixed(1)}" />
          <circle class="node-circle ${trackCls}" r="${r.toFixed(1)}" />
          ${showThisLabel ? `<text class="node-label" y="${(r + 14).toFixed(1)}" text-anchor="middle">${esc(shortNodeTitle(p))}</text>` : ""}
        </g>`;
      })
      .join("");

    svg.innerHTML = `<rect class="graph-bg-hit" x="0" y="0" width="820" height="560" fill="transparent" />${bgHtml}<g class="edges-layer">${edgesHtml}</g><g class="nodes-layer">${nodesHtml}</g>`;

    const bgHit = svg.querySelector(".graph-bg-hit");
    if (bgHit) {
      bgHit.addEventListener("click", () => {
        if (state.graph.selectedId !== null) {
          state.graph.selectedId = null;
          state.graph.hoveredId = null;
          renderRelationSvg();
          renderGraphInspector();
        }
      });
    }

    // Bind pointer interactions (hover, click, drag)
    svg.querySelectorAll(".graph-node").forEach((g) => {
      const nid = g.dataset.nodeId;
      const paper = state.paperMap.get(nid);
      if (!paper) return;

      g.addEventListener("mouseenter", (ev) => {
        if (state.graph.draggingId) return;
        state.graph.hoveredId = nid;
        updateGraphHighlightOnly();
        if (tooltip) {
          const wrapRect = document.getElementById("graphCanvasWrap").getBoundingClientRect();
          const conceptNames = (paper.concepts || [])
            .slice(0, 3)
            .map((cid) => state.conceptMap.get(cid)?.short || "")
            .filter(Boolean)
            .join(" · ");
          tooltip.hidden = false;
          tooltip.innerHTML = `
            <strong>${esc(paper.zh_title || paper.title)}</strong>
            <div>${paper.source_track === "cssci" ? "中文 CSSCI" : "海外 Q1"} · ${esc(paper.journal)}</div>
            ${conceptNames ? `<div style="opacity:0.82;margin-top:3px;">${esc(conceptNames)}</div>` : ""}
          `;
          const left = Math.min(wrapRect.width - 280, Math.max(12, ev.clientX - wrapRect.left + 14));
          const top = Math.min(wrapRect.height - 96, Math.max(12, ev.clientY - wrapRect.top - 12));
          tooltip.style.left = `${left}px`;
          tooltip.style.top = `${top}px`;
        }
      });

      g.addEventListener("mouseleave", () => {
        if (state.graph.draggingId) return;
        state.graph.hoveredId = null;
        if (tooltip) tooltip.hidden = true;
        updateGraphHighlightOnly();
      });

      g.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        const startX = ev.clientX;
        const startY = ev.clientY;
        let moved = false;
        state.graph.draggingId = nid;

        const onMove = (moveEv) => {
          const dx = moveEv.clientX - startX;
          const dy = moveEv.clientY - startY;
          if (Math.hypot(dx, dy) > 4) moved = true;
          if (!moved) return;
          const rect = svg.getBoundingClientRect();
          const sx = ((moveEv.clientX - rect.left) / rect.width) * 820;
          const sy = ((moveEv.clientY - rect.top) / rect.height) * 560;
          const nx = Math.min(780, Math.max(40, sx));
          const ny = Math.min(525, Math.max(35, sy));
          state.graph.positions.set(nid, { x: nx, y: ny });
          if (tooltip) tooltip.hidden = true;
          g.setAttribute("transform", `translate(${nx.toFixed(1)}, ${ny.toFixed(1)})`);
          edges.forEach((e, idx) => {
            if (e.source !== nid && e.target !== nid) return;
            const pathEl = svg.querySelector(`[data-edge-idx="${idx}"]`);
            if (!pathEl) return;
            const a = state.graph.positions.get(e.source);
            const b = state.graph.positions.get(e.target);
            if (!a || !b) return;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            const ex = b.x - a.x;
            const ey = b.y - a.y;
            const bend = idx % 2 === 0 ? 0.12 : -0.12;
            const cx = mx - ey * bend;
            const cy = my + ex * bend;
            pathEl.setAttribute("d", `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
          });
        };

        const onUp = () => {
          state.graph.draggingId = null;
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          if (!moved) {
            state.graph.selectedId = nid;
            renderRelationSvg();
            renderGraphInspector();
          }
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
    });
  }

  function updateGraphHighlightOnly() {
    const svg = document.getElementById("relationSvg");
    if (!svg) return;
    const edges = getActiveGraphEdges();
    const focusId = state.graph.hoveredId || state.graph.selectedId;
    const neighborSet = new Set();
    if (focusId) {
      neighborSet.add(focusId);
      for (const e of edges) {
        if (e.source === focusId) neighborSet.add(e.target);
        if (e.target === focusId) neighborSet.add(e.source);
      }
    }
    const degree = new Map();
    for (const e of edges) {
      degree.set(e.source, (degree.get(e.source) || 0) + 1);
      degree.set(e.target, (degree.get(e.target) || 0) + 1);
    }

    svg.querySelectorAll(".graph-edge").forEach((el) => {
      const e = edges[Number(el.dataset.edgeIdx)];
      if (!e) return;
      const isHit = Boolean(focusId && (e.source === focusId || e.target === focusId));
      const isDim = Boolean(focusId && !isHit);
      el.classList.toggle("is-highlight", isHit);
      el.classList.toggle("is-dim", isDim);
    });

    svg.querySelectorAll(".graph-node").forEach((el) => {
      const nid = el.dataset.nodeId;
      const p = state.paperMap.get(nid);
      const matchesConcept = state.graph.concept === "all" || (p?.concepts || []).includes(state.graph.concept);
      const matchesMode = state.graph.mode === "all" || (degree.get(nid) || 0) > 0 || nid === state.graph.selectedId;
      const isDim = !matchesConcept || !matchesMode || Boolean(focusId && !neighborSet.has(nid));
      el.classList.toggle("is-dim", isDim);
    });
  }

  function renderGraphInspector() {
    const panel = document.getElementById("graphInspector");
    const paper = state.paperMap.get(state.graph.selectedId);
    if (!paper) {
      panel.innerHTML = `<div class="empty-state">点击左侧图谱中的任意论文节点，即可查看其概念坐标、研究方法与中外关联文献。</div>`;
      return;
    }

    const isCssci = paper.source_track === "cssci";
    const conceptBtns = (paper.concepts || [])
      .map((cid) => {
        const c = state.conceptMap.get(cid);
        return c ? `<button class="concept-chip" data-focus-gconcept="${esc(cid)}">${esc(c.label)}</button>` : "";
      })
      .join("");

    const methodBtns = (paper.methods || [])
      .map((mid) => {
        const m = state.methodMap.get(mid);
        return m ? `<span class="method-chip">${esc(m.label)}</span>` : "";
      })
      .join("");

    const relCards = (paper.related || [])
      .filter((r) => state.paperMap.has(r.id))
      .map((r) => {
        const peer = state.paperMap.get(r.id);
        const peerCssci = peer.source_track === "cssci";
        return `
        <div class="inspector-rel-card ${r.is_bilingual_bridge ? "is-bridge" : ""}">
          <div class="related-item-top">
            <span class="rel-track-dot ${peerCssci ? "cssci" : "overseas"}"></span>
            <span class="rel-tag ${relationTagClass(r.relation_type)}">${relationLabel(r.relation_type)}</span>
            <span style="color:var(--text-muted);">${esc(peer.journal)}</span>
          </div>
          <div class="inspector-rel-title">${esc(peer.zh_title || peer.title)}</div>
          <div class="inspector-rel-reason">${esc(r.reason)}</div>
          <div class="inspector-rel-actions">
            <button class="mini-btn" data-inspect-node="${esc(peer.id)}">聚焦该节点</button>
            <button class="mini-btn" data-jump-card="${esc(peer.id)}">读完整卡片 ↗</button>
          </div>
        </div>`;
      })
      .join("");

    const primaryUrl = isCssci ? paper.cnki_url : paper.doi;

    panel.innerHTML = `
      <div class="badge-row">
        <span class="badge ${isCssci ? "badge-cssci" : "badge-overseas"}">${isCssci ? "中文 CSSCI" : "海外 Q1"}</span>
        <span class="badge badge-topic">${esc(shortTopic(paper.topic_bucket))}</span>
      </div>
      <h3 class="inspector-title">${esc(paper.zh_title || paper.title)}</h3>
      <div class="inspector-meta">${esc(paper.journal)} · 发表 ${esc(paper.publication_date || "-")}</div>
      <div class="inspector-feedback">
        <span class="inspector-feedback-label">本机反馈</span>
        ${renderFeedbackGroupHtml(paper.id, false)}
      </div>
      ${paper.one_sentence_tldr ? `<div class="inspector-tldr">${esc(paper.one_sentence_tldr)}</div>` : ""}

      <div class="inspector-section-label">概念坐标（点击在图谱中聚焦）</div>
      <div class="concept-row">${conceptBtns || '<span style="color:var(--text-muted);font-size:12px;">暂无概念标签</span>'}</div>

      ${methodBtns ? `<div class="inspector-section-label">研究方法</div><div class="concept-row">${methodBtns}</div>` : ""}

      <div class="inspector-section-label">最相关文献（${(paper.related || []).length} 篇）</div>
      <div class="inspector-rel-list">${relCards || '<div style="color:var(--text-muted);font-size:13px;">暂未检测到强关联邻接文献。</div>'}</div>

      <div class="inspector-footer">
        <button class="action-link" data-jump-card="${esc(paper.id)}">在专栏中阅读全文摘要 →</button>
        ${primaryUrl ? `<a class="action-link" href="${esc(primaryUrl)}" target="_blank" rel="noopener noreferrer">${isCssci ? "知网题录 ↗" : "DOI 原文 ↗"}</a>` : ""}
      </div>
    `;

    panel.querySelectorAll("[data-fb-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setPaperFeedback(btn.dataset.fbId, btn.dataset.fbStatus);
      });
    });

    panel.querySelectorAll("[data-inspect-node]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.graph.selectedId = btn.dataset.inspectNode;
        renderRelationSvg();
        renderGraphInspector();
      });
    });

    panel.querySelectorAll("[data-jump-card]").forEach((btn) => {
      btn.addEventListener("click", () => jumpToPaperCard(btn.dataset.jumpCard));
    });

    panel.querySelectorAll("[data-focus-gconcept]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.focusGconcept;
        state.graph.concept = state.graph.concept === cid ? "all" : cid;
        renderGraphConceptStrip();
        renderRelationSvg();
      });
    });
  }

  function renderConceptRadarAndBridges() {
    const radarGrid = document.getElementById("conceptRadarGrid");
    const catalog = state.data.relations?.concept_catalog || [];

    radarGrid.innerHTML = catalog
      .map((c) => {
        const cnPct = c.total ? Math.round((c.cssci / c.total) * 100) : 0;
        const enPct = 100 - cnPct;
        let signalText = "中外共振";
        let signalCls = "signal-balanced";
        if (c.cssci === 0 && c.overseas >= 2) {
          signalText = "海外密集 · 中文空白";
          signalCls = "signal-overseas-gap";
        } else if (c.overseas === 0 && c.cssci >= 2) {
          signalText = "中文密集 · 国际机会";
          signalCls = "signal-cssci-lead";
        }
        return `
        <button class="radar-row" data-radar-concept="${esc(c.id)}">
          <div class="radar-top">
            <span class="radar-name">${esc(c.label)}</span>
            <span class="radar-signal ${signalCls}">${signalText}</span>
          </div>
          <div class="radar-bar">
            <span class="bar-cssci" style="width:${cnPct}%"></span>
            <span class="bar-overseas" style="width:${enPct}%"></span>
          </div>
          <div class="radar-counts">
            <span>中文 CSSCI ${c.cssci} 篇</span>
            <span>共 ${c.total} 篇 · 海外 Q1 ${c.overseas} 篇</span>
          </div>
        </button>`;
      })
      .join("");

    radarGrid.querySelectorAll("[data-radar-concept]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.graph.concept = btn.dataset.radarConcept;
        state.graph.mode = "all";
        updateGraphModeButtons();
        renderGraphConceptStrip();
        renderRelationSvg();
        document.getElementById("graphCanvasWrap").scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });

    const bridgesGrid = document.getElementById("bilingualBridgesGrid");
    const bridges = (state.data.relations?.bilingual_bridges || []).slice(0, 8);
    bridgesGrid.innerHTML = bridges
      .map((e) => {
        const p1 = state.paperMap.get(e.source);
        const p2 = state.paperMap.get(e.target);
        if (!p1 || !p2) return "";
        const cn = p1.source_track === "cssci" ? p1 : p2;
        const en = p1.source_track === "cssci" ? p2 : p1;
        return `
        <article class="bridge-card">
          <div class="bridge-reason-bar">
            <span>✦ ${esc(e.reason)}</span>
            <span class="bridge-score">关联度 ${e.score}</span>
          </div>
          <div class="bridge-pair">
            <button class="bridge-side" data-jump-bridge="${esc(cn.id)}">
              <span class="badge badge-cssci" style="align-self:flex-start;">中文 CSSCI</span>
              <span class="bridge-side-title">${esc(cn.zh_title || cn.title)}</span>
              <span class="bridge-side-meta">${esc(cn.journal)} · ${esc(cn.publication_date)}</span>
            </button>
            <div class="bridge-connector" aria-hidden="true">⇄</div>
            <button class="bridge-side" data-jump-bridge="${esc(en.id)}">
              <span class="badge badge-overseas" style="align-self:flex-start;">海外 Q1</span>
              <span class="bridge-side-title">${esc(en.zh_title || en.title)}</span>
              <span class="bridge-side-meta">${esc(en.journal)} · ${esc(en.publication_date)}</span>
            </button>
          </div>
        </article>`;
      })
      .join("");

    bridgesGrid.querySelectorAll("[data-jump-bridge]").forEach((btn) => {
      btn.addEventListener("click", () => jumpToPaperCard(btn.dataset.jumpBridge));
    });
  }

  function updateGraphModeButtons() {
    document.querySelectorAll("#graphModeSegment .seg-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.mode === state.graph.mode);
    });
  }

  function renderGraphView() {
    renderGraphSummaryPills();
    renderGraphConceptStrip();
    updateGraphModeButtons();
    renderRelationSvg();
    renderGraphInspector();
    renderConceptRadarAndBridges();
  }

  /* ==================== View 3: Topics & Methods ==================== */
  function renderTopicsView() {
    const grid = document.getElementById("topicGrid");
    const methodGrid = document.getElementById("methodGrid");
    const tbody = document.getElementById("indexTableBody");
    const order = state.data.topic_order || [];
    const papers = state.data.papers || [];

    grid.innerHTML = order
      .map((bucket) => {
        const sub = papers.filter((p) => p.topic_bucket === bucket);
        const cn = sub.filter((p) => p.source_track === "cssci").length;
        const en = sub.length - cn;
        const cnPct = sub.length ? Math.round((cn / sub.length) * 100) : 0;
        const enPct = sub.length ? 100 - cnPct : 0;
        return `
        <button class="topic-card" data-open-topic="${esc(bucket)}">
          <div class="topic-card-top">
            <h3>${esc(bucket)}</h3>
            <span class="topic-card-count">${sub.length}</span>
          </div>
          <div class="topic-bar">
            <span class="bar-cssci" style="width:${cnPct}%"></span>
            <span class="bar-overseas" style="width:${enPct}%"></span>
          </div>
          <div class="topic-card-sub">中文 CSSCI ${cn} 篇 ｜ 海外 Q1 ${en} 篇</div>
        </button>`;
      })
      .join("");

    grid.querySelectorAll("[data-open-topic]").forEach((card) => {
      card.addEventListener("click", () => {
        state.topic = card.dataset.openTopic;
        state.issueDate = "all";
        state.track = "all";
        state.concept = "all";
        state.method = "all";
        state.feedbackFilter = "all";
        updateTrackButtons();
        updateFeedbackUI();
        renderIssueStrip();
        renderTopicPills();
        renderPapers();
        setView("column");
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    const methods = state.data.relations?.method_catalog || [];
    methodGrid.innerHTML = methods
      .map(
        (m) => `<button class="method-card-btn" data-open-method="${esc(m.id)}">
          <span>${esc(m.label)}</span>
          <span class="method-card-count">${m.total} 篇（中${m.cssci}/外${m.overseas}）</span>
        </button>`
      )
      .join("");

    methodGrid.querySelectorAll("[data-open-method]").forEach((btn) => {
      btn.addEventListener("click", () => filterColumnByMethod(btn.dataset.openMethod));
    });

    const sorted = [...papers].sort((a, b) =>
      String(b.publication_date || "").localeCompare(String(a.publication_date || ""))
    );

    tbody.innerHTML = sorted
      .map((p) => {
        const isCssci = p.source_track === "cssci";
        const url = isCssci ? p.cnki_url : p.doi;
        const cTags = (p.concepts || [])
          .slice(0, 3)
          .map((cid) => {
            const c = state.conceptMap.get(cid);
            return c ? `<span class="table-concept-tag">${esc(c.short)}</span>` : "";
          })
          .join("");
        return `
        <tr>
          <td style="white-space:nowrap;font-family:var(--font-mono);font-size:12.5px;">${esc(p.publication_date || "-")}</td>
          <td><span class="badge ${isCssci ? "badge-cssci" : "badge-overseas"}">${isCssci ? "中文" : "海外"}</span></td>
          <td style="white-space:nowrap;">${esc(shortTopic(p.topic_bucket))}</td>
          <td><em>${esc(p.journal)}</em></td>
          <td>
            <button class="table-title-btn" data-jump-paper="${esc(p.id)}">${esc(p.zh_title || p.title)}</button>
            ${p.one_sentence_tldr ? `<div class="table-tldr">${esc(p.one_sentence_tldr)}</div>` : ""}
            ${cTags ? `<div class="table-concepts">${cTags}</div>` : ""}
          </td>
          <td style="white-space:nowrap;">
            ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${isCssci ? "知网" : "DOI"} ↗</a>` : "-"}
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("[data-jump-paper]").forEach((btn) => {
      btn.addEventListener("click", () => jumpToPaperCard(btn.dataset.jumpPaper));
    });
  }

  /* ==================== View 4 & 5: Reserved & About ==================== */
  function renderReservedView() {
    const sections = state.data.profile.sections || {};
    const keys = ["publications", "projects", "teaching"];
    const grid = document.getElementById("reservedGrid");

    grid.innerHTML = keys
      .map((k) => {
        const sec = sections[k];
        if (!sec || sec.enabled === false) return "";
        const items = Array.isArray(sec.items) ? sec.items : [];
        const body = items.length
          ? `<ul class="reserved-list">${items
              .map(
                (it) =>
                  `<li><strong>${esc(it.title)}</strong>${it.meta ? ` — ${esc(it.meta)}` : ""}${
                    it.url ? ` <a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">查看 ↗</a>` : ""
                  }</li>`
              )
              .join("")}</ul>`
          : `<div class="reserved-empty">${esc(sec.status_note || "内容整理中，敬请期待。")}</div>`;

        return `
        <section class="reserved-card">
          <div class="reserved-sub">${esc(sec.subtitle || "")}</div>
          <h3>${esc(sec.title || k)}</h3>
          ${body}
        </section>`;
      })
      .join("");
  }

  function renderAboutView() {
    const { profile, stats, relations } = state.data;
    document.getElementById("aboutBio").textContent = profile.bio || "";
    document.getElementById("aboutInterests").innerHTML = (profile.research_interests || [])
      .map((x) => `<li>${esc(x)}</li>`)
      .join("");

    const notes = [
      ...(profile.methodology_notes || []),
      "文献关联图谱基于双语受控概念词表与研究方法轴做 IDF 加权计算，专门标注中文 CSSCI 与海外 Q1 的跨语种「中外呼应」连线，每条关联均可回溯具体共享概念与方法。"
    ];
    document.getElementById("aboutMethodology").innerHTML = notes.map((x) => `<li>${esc(x)}</li>`).join("");

    document.getElementById("aboutStats").innerHTML = `
      <div class="kv-row"><dt>累计收录文献</dt><dd>${stats.total_papers} 篇</dd></div>
      <div class="kv-row"><dt>中文 CSSCI 核心</dt><dd>${stats.cssci_count} 篇</dd></div>
      <div class="kv-row"><dt>海外 Q1 顶刊</dt><dd>${stats.overseas_count} 篇</dd></div>
      <div class="kv-row"><dt>涉及刊物数量</dt><dd>${stats.journal_count} 种</dd></div>
      <div class="kv-row"><dt>自动识别关联边</dt><dd>${relations?.stats?.edge_count || 0} 条</dd></div>
      <div class="kv-row"><dt>中外呼应配对</dt><dd>${relations?.stats?.bilingual_bridge_count || 0} 组</dd></div>
      <div class="kv-row"><dt>最近更新日期</dt><dd>${esc(stats.latest_digest_date || "-")}</dd></div>
    `;

    const links = [];
    if (profile.github_username) {
      links.push(
        `<a class="action-link" href="https://github.com/${esc(profile.github_username)}" target="_blank" rel="noopener noreferrer">GitHub @${esc(profile.github_username)} ↗</a>`
      );
    }
    if (profile.orcid) {
      links.push(
        `<a class="action-link" href="https://orcid.org/${esc(profile.orcid)}" target="_blank" rel="noopener noreferrer">ORCID ↗</a>`
      );
    }
    if (profile.email) {
      links.push(`<a class="action-link" href="mailto:${esc(profile.email)}">Email ↗</a>`);
    }
    const linksBox = document.getElementById("aboutLinksBox");
    if (links.length) {
      document.getElementById("aboutLinks").innerHTML = `<div class="card-links" style="flex-wrap:wrap;">${links.join("")}</div>`;
    } else {
      linksBox.hidden = true;
    }
  }

  function updateTrackButtons() {
    document.querySelectorAll("#trackSegment .seg-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.track === state.track);
    });
  }

  function exportFeedbackPackage() {
    const papers = state.data.papers || [];
    const rated = [];
    for (const p of papers) {
      const fb = state.feedback.get(p.id);
      if (fb) rated.push({ paper: p, fb });
    }
    if (!rated.length) return;

    const today = new Date().toISOString().slice(0, 10);
    const stars = rated.filter((x) => x.fb.status === "star");
    const fits = rated.filter((x) => x.fb.status === "fit");
    const offs = rated.filter((x) => x.fb.status === "off");

    const lines = [
      `# 学术坐标系 · 本机阅读反馈复盘包（${today}）`,
      "",
      `> **导出时间**：${today} ｜ **总归档**：${papers.length} 篇 ｜ **已标注**：${rated.length} 篇（★ 精读 ${stars.length} ｜ ✓ 切题 ${fits.length} ｜ ✕ 偏题 ${offs.length}）`,
      "",
      "本文件由浏览器本地标注一键导出，可直接用于满月检索策略调优、抽题权重校准与图谱概念词表迭代。",
      ""
    ];

    lines.push(`## 一、★ 精读（强正样本，${stars.length} 篇）`, "");
    if (!stars.length) {
      lines.push("*暂无标注。*", "");
    } else {
      stars.forEach(({ paper: p, fb }, idx) => {
        lines.push(`### ${idx + 1}. ${p.zh_title || p.title}`);
        if (p.source_track === "overseas" && p.title) lines.push(`- 英文原题：${p.title}`);
        lines.push(`- 期刊：*${p.journal}*（${p.journal_tier}）｜发表：${p.publication_date}｜专题：${p.topic_bucket}`);
        if (fb.note) lines.push(`- 本机备注：${fb.note}`);
        if (p.doi) lines.push(`- DOI：${p.doi}`);
        if (p.cnki_url) lines.push(`- 知网：${p.cnki_url}`);
        if (p.one_sentence_tldr) lines.push(`- 核心结论：${p.one_sentence_tldr}`);
        if (p.takeaway) lines.push(`- 可借鉴启示：${p.takeaway}`);
        lines.push("");
      });
    }

    lines.push(`## 二、✓ 切题（温和正样本，${fits.length} 篇）`, "");
    if (!fits.length) {
      lines.push("*暂无标注。*", "");
    } else {
      lines.push("| 轨道 | 专题 | 期刊 | 题名 | 备注 | 链接 |");
      lines.push("| --- | --- | --- | --- | --- | --- |");
      fits.forEach(({ paper: p, fb }) => {
        const track = p.source_track === "cssci" ? "中文" : "海外";
        const link = p.doi ? `[DOI](${p.doi})` : p.cnki_url ? `[知网](${p.cnki_url})` : "-";
        lines.push(`| ${track} | ${shortTopic(p.topic_bucket)} | *${p.journal}* | ${String(p.zh_title || p.title).replace(/\|/g, "｜")} | ${String(fb.note || "-").replace(/\|/g, "｜")} | ${link} |`);
      });
      lines.push("");
    }

    lines.push(`## 三、✕ 偏题（负样本 · 检索调优依据，${offs.length} 篇）`, "");
    if (!offs.length) {
      lines.push("*暂无标注。*", "");
    } else {
      lines.push("| 轨道 | 专题 | 期刊 | 题名 | 概念标签 | 备注 |");
      lines.push("| --- | --- | --- | --- | --- | --- |");
      offs.forEach(({ paper: p, fb }) => {
        const track = p.source_track === "cssci" ? "中文" : "海外";
        const concepts = (p.concepts || []).map((cid) => state.conceptMap.get(cid)?.short || cid).join("、") || "-";
        lines.push(`| ${track} | ${shortTopic(p.topic_bucket)} | *${p.journal}* | ${String(p.zh_title || p.title).replace(/\|/g, "｜")} | ${concepts} | ${String(fb.note || "-").replace(/\|/g, "｜")} |`);
      });
      lines.push("");
    }

    const structured = {
      exported_at: new Date().toISOString(),
      total_archive: papers.length,
      summary: { star: stars.length, fit: fits.length, off: offs.length },
      items: rated.map(({ paper: p, fb }) => ({
        id: p.id,
        status: fb.status,
        note: fb.note,
        updated_at: fb.updated_at,
        source_track: p.source_track,
        topic_bucket: p.topic_bucket,
        journal: p.journal,
        publication_date: p.publication_date,
        digest_date: p.digest_date,
        zh_title: p.zh_title,
        title: p.title,
        concepts: p.concepts || [],
        methods: p.methods || [],
        doi: p.doi || "",
        cnki_url: p.cnki_url || ""
      }))
    };

    lines.push("## 四、结构化反馈数据（供自动调优脚本读取）", "", "```json", JSON.stringify(structured, null, 2), "```", "");

    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `学术坐标系_反馈复盘包_${today}.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已导出反馈复盘包（共 ${rated.length} 篇标注）`);
  }

  function bindEvents() {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        setView(btn.dataset.view);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    document.getElementById("brandLink").addEventListener("click", (e) => {
      e.preventDefault();
      setView("column");
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    document.getElementById("heroOpenGraphBtn").addEventListener("click", () => {
      setView("graph");
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    document.getElementById("heroOpenTopicsBtn").addEventListener("click", () => {
      setView("topics");
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    document.getElementById("themeToggle").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme");
      applyTheme(cur === "dark" ? "light" : "dark");
    });

    const searchInput = document.getElementById("searchInput");
    const clearBtn = document.getElementById("clearSearchBtn");
    searchInput.addEventListener("input", () => {
      state.query = searchInput.value;
      clearBtn.hidden = !state.query;
      renderPapers();
    });
    clearBtn.addEventListener("click", () => {
      state.query = "";
      searchInput.value = "";
      clearBtn.hidden = true;
      renderPapers();
    });

    document.querySelectorAll("#trackSegment .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.track = btn.dataset.track;
        updateTrackButtons();
        renderPapers();
      });
    });

    document.getElementById("readingListBtn").addEventListener("click", () => {
      state.feedbackFilter = state.feedbackFilter === "star" ? "all" : "star";
      if (state.feedbackFilter === "star") {
        state.issueDate = "all";
        setView("column");
        renderIssueStrip();
      }
      updateFeedbackUI();
      renderPapers();
    });

    document.getElementById("hideOffBtn").addEventListener("click", () => {
      state.hideOffTopic = !state.hideOffTopic;
      updateFeedbackUI();
      renderPapers();
    });

    const expandAllBtn = document.getElementById("expandAllBtn");
    expandAllBtn.addEventListener("click", () => {
      state.expandAll = !state.expandAll;
      expandAllBtn.classList.toggle("is-active", state.expandAll);
      expandAllBtn.setAttribute("aria-pressed", String(state.expandAll));
      expandAllBtn.textContent = state.expandAll ? "收起全部摘要" : "展开全部摘要";
      renderPapers();
    });

    document.getElementById("exportFeedbackBtn").addEventListener("click", exportFeedbackPackage);

    // Graph controls
    document.querySelectorAll("#graphModeSegment .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.graph.mode = btn.dataset.mode;
        updateGraphModeButtons();
        renderRelationSvg();
      });
    });

    const labelBtn = document.getElementById("toggleGraphLabelsBtn");
    labelBtn.addEventListener("click", () => {
      state.graph.showLabels = !state.graph.showLabels;
      labelBtn.classList.toggle("is-active", state.graph.showLabels);
      labelBtn.setAttribute("aria-pressed", String(state.graph.showLabels));
      renderRelationSvg();
    });

    document.getElementById("resetGraphBtn").addEventListener("click", () => {
      state.graph.mode = "all";
      state.graph.concept = "all";
      state.graph.hoveredId = null;
      computeDeterministicLayout();
      renderGraphView();
      showToast("已重置图谱坐标与筛选");
    });
  }

  async function boot() {
    initTheme();
    loadFeedback();

    if (window.__SITE_DATA__) {
      state.data = window.__SITE_DATA__;
    } else {
      const resp = await fetch("./data/archive.json");
      state.data = await resp.json();
    }

    state.paperMap = new Map((state.data.papers || []).map((p) => [p.id, p]));
    state.conceptMap = new Map((state.data.relations?.concept_catalog || []).map((c) => [c.id, c]));
    state.methodMap = new Map((state.data.relations?.method_catalog || []).map((m) => [m.id, m]));

    renderProfileAndStats();
    renderIssueStrip();
    renderTopicPills();
    renderTopicsView();
    renderReservedView();
    renderAboutView();
    updateFeedbackUI();
    bindEvents();
    renderPapers();
  }

  boot().catch((err) => {
    const list = document.getElementById("paperList");
    if (list) list.innerHTML = `<div class="empty-state">数据加载失败：${esc(err.message)}</div>`;
  });
})();
