(function () {
  "use strict";

  const STAR_KEY = "lis_frontier_starred_ids_v1";
  const THEME_KEY = "lis_frontier_theme_v1";

  const state = {
    data: null,
    view: "column",
    issueDate: "all",
    track: "all",
    topic: "all",
    query: "",
    starredOnly: false,
    expandAll: false,
    starred: new Set()
  };

  function loadStars() {
    try {
      const raw = JSON.parse(localStorage.getItem(STAR_KEY) || "[]");
      if (Array.isArray(raw)) state.starred = new Set(raw);
    } catch {
      state.starred = new Set();
    }
  }

  function saveStars() {
    try {
      localStorage.setItem(STAR_KEY, JSON.stringify([...state.starred]));
    } catch {
      // ignore storage errors
    }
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

  function formatCitation(p) {
    const authors = (p.authors || []).join(", ");
    const year = String(p.publication_date || p.digest_date || "").slice(0, 4);
    const title = p.source_track === "cssci" ? p.zh_title : p.title;
    const ref = p.doi || p.cnki_url || "";
    return `${authors}${authors ? ". " : ""}${title}. ${p.journal}${year ? `, ${year}` : ""}${ref ? `. ${ref}` : ""}`;
  }

  function updateStarUI() {
    const countEl = document.getElementById("starCount");
    const readingBtn = document.getElementById("readingListBtn");
    const starBtn = document.getElementById("starredOnlyBtn");
    const exportBtn = document.getElementById("exportStarsBtn");

    if (countEl) countEl.textContent = String(state.starred.size);
    if (readingBtn) readingBtn.classList.toggle("is-active", state.starredOnly);
    if (starBtn) {
      starBtn.classList.toggle("is-active", state.starredOnly);
      starBtn.setAttribute("aria-pressed", String(state.starredOnly));
    }
    if (exportBtn) exportBtn.hidden = state.starred.size === 0;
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
  }

  function renderProfileAndStats() {
    const { profile, stats } = state.data;
    document.title = profile.site_title || "图情前沿观察";

    const initials = String(profile.owner_name || "EY")
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    const mark = document.querySelector(".brand-mark");
    if (mark) mark.textContent = initials || "EY";

    document.getElementById("brandName").textContent = profile.owner_name || "Echo Yu";
    document.getElementById("brandSub").textContent = profile.column_name || "图情前沿观察";
    document.getElementById("heroTitle").textContent = profile.site_title || "图情前沿观察";
    document.getElementById("heroBio").textContent = profile.column_tagline || profile.bio || "";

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

    document.getElementById("heroStats").innerHTML = `
      <div class="stat-box"><span class="stat-num">${stats.total_papers}</span><span class="stat-label">累计归档</span></div>
      <div class="stat-box"><span class="stat-num">${stats.cssci_count}</span><span class="stat-label">中文 CSSCI</span></div>
      <div class="stat-box"><span class="stat-num">${stats.overseas_count}</span><span class="stat-label">海外 Q1</span></div>
      <div class="stat-box"><span class="stat-num">${stats.issue_count}</span><span class="stat-label">更新期次</span></div>
    `;

    const backfillHint = document.getElementById("backfillHint");
    if (backfillHint) {
      backfillHint.textContent = stats.overseas_backfill_month
        ? `最近更新：${stats.latest_digest_date} ｜ 海外回溯至 ${stats.overseas_backfill_month}`
        : `最近更新：${stats.latest_digest_date}`;
    }

    document.getElementById("footerCopy").textContent =
      `© ${new Date().getFullYear()} ${profile.owner_name || "Echo Yu"} · ${profile.column_name || "图情前沿观察"}`;
  }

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

  function getFilteredPapers() {
    const q = state.query.trim().toLowerCase();
    return (state.data.papers || []).filter((p) => {
      if (state.issueDate !== "all" && p.digest_date !== state.issueDate) return false;
      if (state.track !== "all" && p.source_track !== state.track) return false;
      if (state.topic !== "all" && p.topic_bucket !== state.topic) return false;
      if (state.starredOnly && !state.starred.has(p.id)) return false;
      if (q) {
        const hay = [
          p.zh_title,
          p.title,
          p.journal,
          (p.authors || []).join(" "),
          (p.institutions || []).join(" "),
          (p.keywords || []).join(" "),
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
    const listEl = document.getElementById("paperList");
    const countEl = document.getElementById("resultsCount");
    const bannerEl = document.getElementById("issueBanner");
    const closingEl = document.getElementById("issueClosing");

    const activeIssue =
      state.issueDate !== "all"
        ? (state.data.issues || []).find((i) => i.digest_date === state.issueDate)
        : null;

    if (activeIssue && !state.query && state.track === "all" && state.topic === "all" && !state.starredOnly) {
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
      listEl.innerHTML = `<div class="empty-state">未找到符合当前筛选条件的文献，请尝试清空搜索词或切换筛选标签。</div>`;
      return;
    }

    listEl.innerHTML = items
      .map((p) => {
        const isCssci = p.source_track === "cssci";
        const isStarred = state.starred.has(p.id);
        const primaryTitle = isCssci ? p.zh_title : p.zh_title || p.title;
        const secondaryTitle = !isCssci && p.title && p.title !== primaryTitle ? p.title : "";
        const authorsStr = (p.authors || []).join("、");
        const instStr = (p.institutions || []).length ? `（${p.institutions.join("；")}）` : "";
        const absLabel = isCssci ? "完整中文摘要原文（知网核验）" : "完整中文摘要精译（点击展开）";
        const absBody = isCssci ? p.abstract || p.zh_abstract : p.zh_abstract || p.abstract;
        const primaryUrl = isCssci ? p.cnki_url || (p.doi ? `https://doi.org/${p.doi.replace(/^https?:\/\/doi\.org\//i, "")}` : "") : p.doi;
        const linkText = isCssci ? "知网题录 ↗" : "DOI 原文 ↗";

        const highlightsHtml = (p.highlights || [])
          .map((h) => `<li><strong>${esc(h.label)}：</strong>${esc(h.detail)}</li>`)
          .join("");

        const kwHtml = (p.keywords || [])
          .slice(0, 6)
          .map((k) => `<span class="kw-chip">#${esc(k)}</span>`)
          .join("");

        return `
        <article class="paper-card" id="paper-${esc(p.id)}">
          <div class="card-top">
            <div class="badge-row">
              <span class="badge ${isCssci ? "badge-cssci" : "badge-overseas"}">${isCssci ? "中文 CSSCI" : "海外 Q1"}</span>
              <span class="badge badge-topic">${esc(p.topic_bucket)}</span>
              <span class="badge-date">发表 ${esc(p.publication_date || "-")} · 归档 ${esc(p.digest_date || "-")}</span>
            </div>
            <button class="star-btn ${isStarred ? "is-starred" : ""}" data-star-id="${esc(p.id)}" aria-label="收藏到精读夹">
              ${isStarred ? "★ 已收藏" : "☆ 想精读"}
            </button>
          </div>

          <h3 class="paper-title">${esc(primaryTitle)}</h3>
          ${secondaryTitle ? `<p class="paper-subtitle">${esc(secondaryTitle)}</p>` : ""}

          <div class="paper-meta">
            <span class="paper-journal">${esc(p.journal)}<span style="font-weight:400;color:var(--text-muted)">（${esc(p.journal_tier)}）</span></span>
            ${authorsStr ? `<span>${esc(authorsStr)}${esc(instStr)}</span>` : ""}
          </div>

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

    listEl.querySelectorAll("[data-star-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.starId;
        if (state.starred.has(id)) {
          state.starred.delete(id);
          showToast("已从精读夹移除");
        } else {
          state.starred.add(id);
          showToast("已加入本地精读夹");
        }
        saveStars();
        updateStarUI();
        renderPapers();
      });
    });

    listEl.querySelectorAll("[data-cite-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const paper = state.data.papers.find((x) => x.id === btn.dataset.citeId);
        if (!paper) return;
        const text = formatCitation(paper);
        try {
          await navigator.clipboard.writeText(text);
          showToast("已复制规范题录");
        } catch {
          showToast("复制失败，请手动选中复制");
        }
      });
    });
  }

  function renderTopicsView() {
    const grid = document.getElementById("topicGrid");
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
        state.starredOnly = false;
        updateTrackButtons();
        updateStarUI();
        renderIssueStrip();
        renderTopicPills();
        renderPapers();
        setView("column");
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    const sorted = [...papers].sort((a, b) =>
      String(b.publication_date || "").localeCompare(String(a.publication_date || ""))
    );

    tbody.innerHTML = sorted
      .map((p) => {
        const isCssci = p.source_track === "cssci";
        const url = isCssci ? p.cnki_url : p.doi;
        return `
        <tr>
          <td style="white-space:nowrap;font-family:var(--font-mono);font-size:12.5px;">${esc(p.publication_date || "-")}</td>
          <td><span class="badge ${isCssci ? "badge-cssci" : "badge-overseas"}">${isCssci ? "中文" : "海外"}</span></td>
          <td style="white-space:nowrap;">${esc(shortTopic(p.topic_bucket))}</td>
          <td><em>${esc(p.journal)}</em></td>
          <td>
            <button class="table-title-btn" data-jump-paper="${esc(p.id)}">${esc(p.zh_title || p.title)}</button>
            ${p.one_sentence_tldr ? `<div class="table-tldr">${esc(p.one_sentence_tldr)}</div>` : ""}
          </td>
          <td style="white-space:nowrap;">
            ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${isCssci ? "知网" : "DOI"} ↗</a>` : "-"}
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("[data-jump-paper]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.jumpPaper;
        state.issueDate = "all";
        state.track = "all";
        state.topic = "all";
        state.query = "";
        state.starredOnly = false;
        document.getElementById("searchInput").value = "";
        document.getElementById("clearSearchBtn").hidden = true;
        updateTrackButtons();
        updateStarUI();
        renderIssueStrip();
        renderTopicPills();
        renderPapers();
        setView("column");
        requestAnimationFrame(() => {
          const card = document.getElementById(`paper-${id}`);
          if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      });
    });
  }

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
    const { profile, stats } = state.data;
    document.getElementById("aboutBio").textContent = profile.bio || "";
    document.getElementById("aboutInterests").innerHTML = (profile.research_interests || [])
      .map((x) => `<li>${esc(x)}</li>`)
      .join("");
    document.getElementById("aboutMethodology").innerHTML = (profile.methodology_notes || [])
      .map((x) => `<li>${esc(x)}</li>`)
      .join("");

    document.getElementById("aboutStats").innerHTML = `
      <div class="kv-row"><dt>累计收录文献</dt><dd>${stats.total_papers} 篇</dd></div>
      <div class="kv-row"><dt>中文 CSSCI 核心</dt><dd>${stats.cssci_count} 篇</dd></div>
      <div class="kv-row"><dt>海外 Q1 顶刊</dt><dd>${stats.overseas_count} 篇</dd></div>
      <div class="kv-row"><dt>涉及刊物数量</dt><dd>${stats.journal_count} 种</dd></div>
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

  function exportStarredMarkdown() {
    const starredPapers = (state.data.papers || []).filter((p) => state.starred.has(p.id));
    if (!starredPapers.length) return;
    const lines = [
      `# 精读待办文献清单（导出于 ${new Date().toISOString().slice(0, 10)}）`,
      ""
    ];
    starredPapers.forEach((p, idx) => {
      lines.push(`## ${idx + 1}. ${p.zh_title || p.title}`);
      if (p.source_track === "overseas" && p.title) lines.push(`- 英文原题：${p.title}`);
      lines.push(`- 期刊：*${p.journal}*（${p.journal_tier}）｜发表日期：${p.publication_date}`);
      lines.push(`- 专题：${p.topic_bucket}`);
      if (p.doi) lines.push(`- DOI：${p.doi}`);
      if (p.cnki_url) lines.push(`- 知网：${p.cnki_url}`);
      if (p.one_sentence_tldr) lines.push(`- 核心结论：${p.one_sentence_tldr}`);
      if (p.takeaway) lines.push(`- 可借鉴启示：${p.takeaway}`);
      lines.push("");
    });
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `图情精读清单_${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已导出 ${starredPapers.length} 篇精读清单`);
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

    const toggleStarredOnly = () => {
      state.starredOnly = !state.starredOnly;
      if (state.starredOnly) {
        state.issueDate = "all";
        setView("column");
        renderIssueStrip();
      }
      updateStarUI();
      renderPapers();
    };
    document.getElementById("starredOnlyBtn").addEventListener("click", toggleStarredOnly);
    document.getElementById("readingListBtn").addEventListener("click", toggleStarredOnly);

    const expandAllBtn = document.getElementById("expandAllBtn");
    expandAllBtn.addEventListener("click", () => {
      state.expandAll = !state.expandAll;
      expandAllBtn.classList.toggle("is-active", state.expandAll);
      expandAllBtn.setAttribute("aria-pressed", String(state.expandAll));
      expandAllBtn.textContent = state.expandAll ? "收起全部摘要" : "展开全部摘要";
      renderPapers();
    });

    document.getElementById("exportStarsBtn").addEventListener("click", exportStarredMarkdown);
  }

  async function boot() {
    initTheme();
    loadStars();

    if (window.__SITE_DATA__) {
      state.data = window.__SITE_DATA__;
    } else {
      const resp = await fetch("./data/archive.json");
      state.data = await resp.json();
    }

    renderProfileAndStats();
    renderIssueStrip();
    renderTopicPills();
    renderTopicsView();
    renderReservedView();
    renderAboutView();
    updateStarUI();
    bindEvents();
    renderPapers();
  }

  boot().catch((err) => {
    const list = document.getElementById("paperList");
    if (list) list.innerHTML = `<div class="empty-state">数据加载失败：${esc(err.message)}</div>`;
  });
})();
