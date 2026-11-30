/**
 * 包详情页：文档 / Demo 页签与文档浏览器。
 *
 * 文档内容来自 <package>/docs/data.js，该文件由 tools/build-docs.mjs
 * 从 UPM 包仓库中的 markdown 生成。
 */
(function () {
  'use strict';

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function safeDecode(text) {
    try {
      return decodeURIComponent(text);
    } catch (error) {
      return text;
    }
  }

  function parseRoute() {
    var raw = location.hash.replace(/^#/, '');
    if (raw === 'demos') {
      return { tab: 'demos', slug: '', anchor: '' };
    }
    if (raw.indexOf('doc/') === 0) {
      var rest = raw.slice(4);
      var slash = rest.indexOf('/');
      var slug = slash >= 0 ? rest.slice(0, slash) : rest;
      var anchor = slash >= 0 ? safeDecode(rest.slice(slash + 1)) : '';
      return { tab: 'doc', slug: safeDecode(slug), anchor: anchor };
    }
    return { tab: 'doc', slug: '', anchor: '' };
  }

  function DocShell(root) {
    this.root = root;
    this.packageId = root.getAttribute('data-doc-package');
    this.data = (window.SPACE_DOCS || {})[this.packageId] || null;
    this.articleEl = root.querySelector('[data-doc-article]');
    this.tocEl = root.querySelector('[data-doc-toc]');
    this.searchEl = root.querySelector('[data-doc-search]');
    this.sourceEl = root.querySelector('[data-doc-source]');
    this.pagerEl = root.querySelector('[data-doc-pager]');
    this.toggleEl = root.querySelector('[data-doc-toggle]');
    this.backdropEl = root.querySelector('[data-doc-backdrop]');
    this.statusEl = root.querySelector('[data-doc-status]');
    this.crumbsEl = root.querySelector('[data-doc-crumbs]');
    this.crumbPageEl = root.querySelector('[data-doc-crumb-page]');
    this.crumbSectionEl = root.querySelector('[data-doc-crumb-section]');
    this.crumbLinkEl = root.querySelector('[data-doc-crumb-link]');
    this.order = [];
    this.currentSlug = '';
    this.currentSection = '';
    this.spyRaf = 0;
    this.scrollSpyBound = false;
    this.tickSpy = null;

    if (this.statusEl) {
      this.statusEl.hidden = Boolean(this.data);
      if (!this.data) {
        this.statusEl.textContent = '未找到文档数据，请先运行 node tools/build-docs.mjs 生成 docs/data.js。';
      }
    }

    this.bindEvents();
    this.renderToc();
    this.bindScrollSpy();
  }

  /* 滚动时高亮当前章节，让「页面 → 二级标题」的层级始终可见 */
  DocShell.prototype.bindScrollSpy = function () {
    if (this.scrollSpyBound) {
      return;
    }
    this.scrollSpyBound = true;

    var self = this;
    function tick() {
      var panel = self.root.closest('.lib-tabpanel');
      if (panel && panel.hidden) {
        return;
      }
      if (!self.articleEl || !self.tocEl) {
        return;
      }
      /* 分节视图下当前节点固定，不做滚动跟随 */
      if (self.currentSection) {
        self.syncSectionActive();
        return;
      }

      var headings = self.articleEl.querySelectorAll('h2');
      var readingLine = 150;
      var currentId = '';
      for (var i = 0; i < headings.length; i++) {
        if (headings[i].offsetParent === null) {
          continue;
        }
        if (headings[i].getBoundingClientRect().top <= readingLine) {
          currentId = headings[i].id;
        }
      }
      /* 正文已进入阅读区但没有章节越过阅读线时，默认选中第一章 */
      if (!currentId && headings.length) {
        var articleTop = self.articleEl.getBoundingClientRect().top;
        if (articleTop < window.innerHeight * 0.55) {
          currentId = headings[0].id;
        }
      }

      var links = self.tocEl.querySelectorAll('.doc-toc-sub a');
      var currentHref = currentId
        ? '#doc/' + self.currentSlug + '/' + encodeURIComponent(currentId)
        : '';
      for (var j = 0; j < links.length; j++) {
        var active = Boolean(currentHref) && links[j].getAttribute('href') === currentHref;
        links[j].classList.toggle('is-active', active);
      }
    }

    this.tickSpy = tick;
    window.addEventListener('scroll', function () {
      cancelAnimationFrame(self.spyRaf);
      self.spyRaf = requestAnimationFrame(tick);
    }, { passive: true });
    window.addEventListener('resize', tick);
  };

  DocShell.prototype.bindEvents = function () {
    var self = this;

    if (this.searchEl) {
      this.searchEl.addEventListener('input', function () {
        self.filterToc(self.searchEl.value);
      });
    }

    if (this.toggleEl) {
      this.toggleEl.addEventListener('click', function () {
        self.setDrawerOpen(!self.root.classList.contains('doc-drawer-open'));
      });
    }

    if (this.backdropEl) {
      this.backdropEl.addEventListener('click', function () {
        self.setDrawerOpen(false);
      });
    }

    if (this.tocEl) {
      this.tocEl.addEventListener('click', function (event) {
        var groupToggle = event.target.closest('.doc-toc-group-title');
        if (groupToggle) {
          self.toggleGroup(groupToggle);
        }
      });
    }

    /* 文档内链接统一走 pushState，避免浏览器按锚点做原生滚动 */
    this.root.addEventListener('click', function (event) {
      var link = event.target.closest('a[href^="#doc"]');
      if (!link) {
        return;
      }
      event.preventDefault();
      self.setDrawerOpen(false);
      if (self.navigateTo) {
        self.navigateTo(link.getAttribute('href'));
      }
    });

    if (this.articleEl) {
      this.articleEl.addEventListener('click', function (event) {
        var link = event.target.closest('a');
        if (!link) {
          return;
        }
        var href = link.getAttribute('href') || '';
        if (href.charAt(0) !== '#') {
          return;
        }
        var id = safeDecode(href.slice(1));
        var target = document.getElementById(id);
        if (!target) {
          return;
        }

        if (!self.isSectionHeading(id)) {
          event.preventDefault();
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }

        event.preventDefault();
        var nextHash = '#doc/' + self.currentSlug + '/' + encodeURIComponent(id);
        if (self.navigateTo) {
          self.navigateTo(nextHash);
        }
      });
    }

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && self.root.classList.contains('doc-drawer-open')) {
        self.setDrawerOpen(false);
      }
    });
  };

  DocShell.prototype.setDrawerOpen = function (open) {
    var isNarrow = window.matchMedia('(max-width: 900px)').matches;
    var shouldOpen = Boolean(open) && isNarrow;
    this.root.classList.toggle('doc-drawer-open', shouldOpen);
    if (this.toggleEl) {
      this.toggleEl.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
    }
    if (this.backdropEl) {
      this.backdropEl.setAttribute('aria-hidden', shouldOpen ? 'false' : 'true');
    }
    document.body.style.overflow = shouldOpen ? 'hidden' : '';
  };

  DocShell.prototype.renderToc = function () {
    if (!this.tocEl) {
      return;
    }
    if (!this.data) {
      this.tocEl.innerHTML = '<p class="doc-status">文档数据未加载，请确认 docs/data.js 存在。</p>';
      return;
    }

    var order = [];
    var html = '';
    this.data.manifest.groups.forEach(function (group, groupIndex) {
      html += '<div class="doc-toc-group" data-group="' + groupIndex + '">';
      html += '<button type="button" class="doc-toc-group-title" aria-expanded="true" aria-controls="doc-group-' + groupIndex + '">';
      html += '<span class="doc-toc-chevron" aria-hidden="true"></span>';
      html += escapeHtml(group.title);
      html += '</button>';
      html += '<ul class="doc-toc-list" id="doc-group-' + groupIndex + '">';
      group.pages.forEach(function (page) {
        order.push(page.slug);
        html += '<li data-page="' + page.slug + '">';
        html += '<a class="doc-toc-link" href="#doc/' + page.slug + '" data-slug="' + page.slug + '">';
        html += escapeHtml(page.title);
        html += '</a></li>';
      });
      html += '</ul></div>';
    });

    this.tocEl.innerHTML = html;
    this.order = order;
  };

  DocShell.prototype.markActive = function (slug) {
    if (!this.tocEl) {
      return;
    }

    var sidebarInner = this.root.querySelector('.doc-sidebar-inner');
    var keptScrollTop = sidebarInner ? sidebarInner.scrollTop : 0;
    var clickedLink = this.tocEl.querySelector('.doc-toc-link[data-slug="' + slug + '"]');
    var clickedTop = clickedLink && sidebarInner ? clickedLink.getBoundingClientRect().top : null;

    var oldSubs = this.tocEl.querySelectorAll('.doc-toc-sub');
    for (var i = 0; i < oldSubs.length; i++) {
      oldSubs[i].parentNode.removeChild(oldSubs[i]);
    }

    var links = this.tocEl.querySelectorAll('.doc-toc-link');
    var activeLink = null;
    for (var j = 0; j < links.length; j++) {
      var selected = links[j].getAttribute('data-slug') === slug;
      links[j].classList.toggle('is-active', selected);
      if (selected) {
        activeLink = links[j];
      }
    }

    var page = this.data.pages[slug];
    if (!activeLink || !page) {
      return;
    }

    var activeGroup = activeLink.closest('.doc-toc-group');
    if (activeGroup && activeGroup.classList.contains('is-collapsed')) {
      activeGroup.classList.remove('is-collapsed');
      var groupButton = activeGroup.querySelector('.doc-toc-group-title');
      if (groupButton) {
        groupButton.setAttribute('aria-expanded', 'true');
      }
    }

    var headings = page.headings.filter(function (heading) {
      return heading.level <= 2;
    });
    if (!headings.length) {
      return;
    }

    var subList = document.createElement('ul');
    subList.className = 'doc-toc-sub';
    headings.forEach(function (heading) {
      var item = document.createElement('li');
      var link = document.createElement('a');
      link.href = '#doc/' + slug + '/' + encodeURIComponent(heading.id);
      link.textContent = heading.text;
      item.appendChild(link);
      subList.appendChild(item);
    });
    activeLink.parentNode.appendChild(subList);

    if (sidebarInner) {
      if (clickedTop === null) {
        sidebarInner.scrollTop = keptScrollTop;
      } else {
        /* 以刚点中的页面项为锚点，让它在重建后停在原来的位置 */
        sidebarInner.scrollTop += activeLink.getBoundingClientRect().top - clickedTop;
      }
      this.ensureTocVisible(activeLink, sidebarInner);
    }
  };

  /* 只把跑出可视区域的当前项带回来，不动用户已经滚到的位置 */
  DocShell.prototype.ensureTocVisible = function (link, inner) {
    if (!link || !inner) {
      return;
    }
    var innerRect = inner.getBoundingClientRect();
    var linkRect = link.getBoundingClientRect();
    var padding = 12;

    if (linkRect.top < innerRect.top + padding) {
      inner.scrollTop += linkRect.top - innerRect.top - padding;
    } else if (linkRect.bottom > innerRect.bottom - padding) {
      inner.scrollTop += linkRect.bottom - innerRect.bottom + padding;
    }
  };

  DocShell.prototype.renderPager = function (slug) {
    if (!this.pagerEl) {
      return;
    }
    var index = this.order.indexOf(slug);
    var prevSlug = index > 0 ? this.order[index - 1] : '';
    var nextSlug = index >= 0 && index < this.order.length - 1 ? this.order[index + 1] : '';
    var html = '';

    if (prevSlug) {
      html += '<a class="doc-prev" href="#doc/' + prevSlug + '">← ' +
        escapeHtml(this.data.pages[prevSlug].title) + '</a>';
    }
    if (nextSlug) {
      html += '<a class="doc-next" href="#doc/' + nextSlug + '">' +
        escapeHtml(this.data.pages[nextSlug].title) + ' →</a>';
    }
    this.pagerEl.innerHTML = html;
  };

  DocShell.prototype.filterToc = function (keyword) {
    if (!this.tocEl) {
      return;
    }
    var lower = String(keyword || '').trim().toLowerCase();
    var groups = this.tocEl.querySelectorAll('.doc-toc-group');

    for (var i = 0; i < groups.length; i++) {
      var group = groups[i];
      var links = group.querySelectorAll('.doc-toc-link');
      var visibleCount = 0;

      for (var j = 0; j < links.length; j++) {
        var text = links[j].textContent.toLowerCase();
        var match = !lower || text.indexOf(lower) >= 0;
        links[j].parentNode.style.display = match ? '' : 'none';
        if (match) {
          visibleCount += 1;
        }
      }

      group.style.display = visibleCount ? '' : 'none';

      if (lower && visibleCount && group.classList.contains('is-collapsed')) {
        group.classList.remove('is-collapsed');
        var groupButton = group.querySelector('.doc-toc-group-title');
        if (groupButton) {
          groupButton.setAttribute('aria-expanded', 'true');
        }
      }
    }
  };

  DocShell.prototype.toggleGroup = function (button) {
    var group = button.closest('.doc-toc-group');
    if (!group) {
      return;
    }
    var collapsed = group.classList.toggle('is-collapsed');
    button.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  };

  DocShell.prototype.isSectionHeading = function (id) {
    if (!this.articleEl || !id) {
      return false;
    }
    var headings = this.articleEl.querySelectorAll('h2');
    for (var i = 0; i < headings.length; i++) {
      if (headings[i].id === id) {
        return true;
      }
    }
    return false;
  };

  /* 给每个正文节点标上所属的二级标题，便于按节过滤 */
  DocShell.prototype.indexSections = function () {
    var nodes = this.articleEl.children;
    var currentId = '';
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node.tagName === 'H2') {
        currentId = node.id;
      }
      node.setAttribute('data-section', currentId);
    }
  };

  DocShell.prototype.setSection = function (id) {
    var validId = this.isSectionHeading(id) ? id : '';
    this.currentSection = validId;

    var nodes = this.articleEl.children;
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].hidden = validId ? nodes[i].getAttribute('data-section') !== validId : false;
    }

    this.updateCrumbs();
    this.syncSectionActive();
  };

  DocShell.prototype.updateCrumbs = function () {
    if (!this.crumbsEl) {
      return;
    }
    if (!this.currentSection) {
      this.crumbsEl.hidden = true;
      return;
    }

    var page = this.data.pages[this.currentSlug];
    var heading = this.articleEl.querySelector('h2[id="' + this.currentSection.replace(/"/g, '\\"') + '"]');

    if (this.crumbPageEl) {
      this.crumbPageEl.textContent = page ? page.title : '';
    }
    if (this.crumbSectionEl) {
      this.crumbSectionEl.textContent = heading ? heading.textContent : this.currentSection;
    }
    if (this.crumbLinkEl) {
      this.crumbLinkEl.href = '#doc/' + this.currentSlug;
    }
    this.crumbsEl.hidden = false;
  };

  DocShell.prototype.syncSectionActive = function () {
    if (!this.tocEl) {
      return;
    }
    var links = this.tocEl.querySelectorAll('.doc-toc-sub a');
    var currentHref = this.currentSection
      ? '#doc/' + this.currentSlug + '/' + encodeURIComponent(this.currentSection)
      : '';
    for (var i = 0; i < links.length; i++) {
      var active = Boolean(currentHref) && links[i].getAttribute('href') === currentHref;
      links[i].classList.toggle('is-active', active);
    }
  };

  DocShell.prototype.show = function (slug, anchor, options) {
    if (!this.data || !this.articleEl) {
      return;
    }

    var targetSlug = slug && this.data.pages[slug] ? slug : this.order[0];
    var page = this.data.pages[targetSlug];
    if (!page) {
      return;
    }

    var changed = targetSlug !== this.currentSlug;
    this.currentSlug = targetSlug;

    if (changed) {
      this.articleEl.innerHTML = page.html;
      this.indexSections();
      if (this.sourceEl) {
        this.sourceEl.href = page.sourceUrl;
      }
      this.renderPager(targetSlug);
      this.markActive(targetSlug);
      if (this.tickSpy) {
        requestAnimationFrame(this.tickSpy);
      }
    }

    this.setSection(anchor || '');
  };

  function initTabs(root, doc) {
    var tabs = Array.prototype.slice.call(root.querySelectorAll('.lib-tab'));
    var tabbar = root.querySelector('.lib-tabbar');
    if (!tabs.length) {
      return;
    }

    function setTab(name, updateHash) {
      tabs.forEach(function (tab) {
        var selected = tab.getAttribute('data-tab') === name;
        tab.setAttribute('aria-selected', selected ? 'true' : 'false');
        tab.tabIndex = selected ? 0 : -1;
        var panel = document.getElementById(tab.getAttribute('aria-controls'));
        if (panel) {
          panel.hidden = !selected;
        }
      });

      if (!updateHash) {
        return;
      }
      if (name === 'demos') {
        if (location.hash !== '#demos') {
          history.replaceState(null, '', '#demos');
        }
      } else if (location.hash.indexOf('#doc') !== 0) {
        history.replaceState(null, '', '#doc');
      }
    }

    function applyRoute(isInitial) {
      var route = parseRoute();
      setTab(route.tab, false);
      if (route.tab === 'doc' && doc) {
        doc.show(route.slug, route.anchor, { scroll: !isInitial });
      }
    }

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        var name = tab.getAttribute('data-tab');
        setTab(name, true);
        if (name === 'doc' && doc) {
          doc.show(doc.currentSlug, '', { scroll: false });
          if (doc.currentSlug) {
            history.replaceState(null, '', '#doc/' + doc.currentSlug);
          }
        }
        tab.focus();
      });
    });

    if (tabbar) {
      tabbar.addEventListener('keydown', function (event) {
        var current = tabs.findIndex(function (tab) {
          return tab.getAttribute('aria-selected') === 'true';
        });
        var base = current === -1 ? 0 : current;

        if (event.key === 'ArrowRight') {
          event.preventDefault();
          tabs[(base + 1) % tabs.length].click();
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          tabs[(base - 1 + tabs.length) % tabs.length].click();
        } else if (event.key === 'Home') {
          event.preventDefault();
          tabs[0].click();
        } else if (event.key === 'End') {
          event.preventDefault();
          tabs[tabs.length - 1].click();
        }
      });
    }

    window.addEventListener('hashchange', function () {
      applyRoute(false);
    });

    window.addEventListener('popstate', function () {
      applyRoute(false);
    });

    if (doc) {
      doc.navigateTo = function (hash) {
        if (location.hash === hash) {
          applyRoute(false);
          return;
        }
        history.pushState(null, '', hash);
        applyRoute(false);
      };
    }

    applyRoute(true);
  }

  function init() {
    var root = document.querySelector('.lib-pages');
    if (!root) {
      return;
    }
    var shellEl = root.querySelector('.doc-shell');
    var doc = shellEl ? new DocShell(shellEl) : null;
    initTabs(root, doc);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
