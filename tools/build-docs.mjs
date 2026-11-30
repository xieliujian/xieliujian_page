#!/usr/bin/env node
/**
 * 文档构建脚本。
 *
 * 唯一数据源：spacetime_unity_packages 仓库中各 UPM 包的 markdown（README.md 与 readme/ 目录）。
 * 一次构建同时产出：
 *   1. 站点文档数据  spacetime/<siteDir>/docs/data.js
 *   2. 离线 CHM 帮助源 docs/help/<package>/
 *
 * 用法：
 *   node tools/build-docs.mjs            从 GitHub 拉取最新 markdown 后构建
 *   node tools/build-docs.mjs --offline  仅使用 .cache 中已下载的 markdown
 *   node tools/build-docs.mjs --only=com.spacetime.core
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_ROOT = path.join(ROOT, '.cache', 'docs');
const HELP_ROOT = path.join(ROOT, 'docs', 'help');

const args = new Set(process.argv.slice(2));
const offline = args.has('--offline');
const onlyArg = process.argv.find((arg) => arg.startsWith('--only='));
const onlyPackage = onlyArg ? onlyArg.slice('--only='.length) : null;

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeEntities(text) {
  return String(text)
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function plainText(html) {
  const stripped = String(html).replace(/<[^>]*>/g, '');
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}

/* 与 GitHub 标题锚点接近：小写、空格转连字符、保留中文与数字 */
function slugify(text) {
  const base = String(text)
    .toLowerCase()
    .replace(/[\u0060*_~]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
  return base || 'section';
}

async function readMarkdown(config, pkg, file) {
  const cachePath = path.join(CACHE_ROOT, pkg.id, file.replaceAll('/', '__'));

  try {
    return await fs.readFile(cachePath, 'utf8');
  } catch (error) {
    if (offline) {
      throw new Error('离线模式缺少缓存：' + pkg.id + '/' + file);
    }
  }

  const rawUrl =
    'https://raw.githubusercontent.com/' +
    config.repo.owner + '/' + config.repo.name + '/' + config.repo.branch + '/' +
    pkg.id + '/' + file;
  const response = await fetch(rawUrl, { headers: { 'User-Agent': 'xieliujian-docs-builder' } });
  if (!response.ok) {
    throw new Error('下载失败 ' + response.status + '：' + rawUrl);
  }

  const text = await response.text();
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  await fs.writeFile(cachePath, text, 'utf8');
  return text;
}

function normalizeHeadingIds(html) {
  const used = new Map();
  const headings = [];

  const withIds = html.replace(/<h([1-6])([^>]*)>([\s\S]*?)<\/h\1>/g, (match, level, attrs, inner) => {
    const text = plainText(inner);
    const base = slugify(text);
    const count = (used.get(base) || 0) + 1;
    used.set(base, count);
    const id = count === 1 ? base : base + '-' + (count - 1);
    headings.push({ level: Number(level), id: id, text: text });
    const cleanAttrs = attrs.replace(/\sid="[^"]*"/g, '');
    return '<h' + level + cleanAttrs + ' id="' + id + '">' + inner + '</h' + level + '>';
  });

  return { html: withIds, headings: headings };
}

function buildSourceMaps(pkg) {
  const slugByFile = new Map();

  pkg.groups.forEach((group) => {
    group.pages.forEach((page) => {
      slugByFile.set(page.file, page.slug);
    });
  });

  return { slugByFile: slugByFile };
}

function encodePath(file) {
  return file.split('/').map(encodeURIComponent).join('/');
}

function repoBlobUrl(config, pkg, file) {
  return 'https://github.com/' + config.repo.owner + '/' + config.repo.name + '/blob/' +
    config.repo.branch + '/' + pkg.id + '/' + encodePath(file);
}

function rawFileUrl(config, pkg, file) {
  return 'https://raw.githubusercontent.com/' + config.repo.owner + '/' + config.repo.name + '/' +
    config.repo.branch + '/' + pkg.id + '/' + encodePath(file);
}

function resolveRelativeFile(currentFile, href) {
  const withoutPrefix = href.replace(/^\.\//, '');
  if (currentFile === 'README.md' && !href.startsWith('.')) {
    return withoutPrefix;
  }
  return path.posix.normalize(path.posix.join(path.posix.dirname(currentFile), withoutPrefix));
}

function rewriteLinks(html, ctx) {
  const { config, pkg, file, mode, slugByFile } = ctx;

  const rewriteHref = (href) => {
    if (!href || /^(https?:|mailto:|tel:|data:|#)/i.test(href)) {
      return href;
    }

    const hashIndex = href.indexOf('#');
    const anchor = hashIndex >= 0 ? href.slice(hashIndex) : '';
    const target = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
    if (!target) {
      return href;
    }

    const resolved = resolveRelativeFile(file, target);
    const isMarkdown = /\.md$/i.test(resolved);
    const slug = slugByFile.get(resolved);

    if (isMarkdown && slug) {
      return mode === 'chm' ? 'pages/' + slug + '.html' + anchor : '#doc/' + slug + anchor;
    }

    return repoBlobUrl(config, pkg, resolved) + anchor;
  };

  return html
    .replace(/(<a\b[^>]*?\shref=")([^"]*)(")/g, (match, before, href, after) => {
      return before + rewriteHref(href) + after;
    })
    .replace(/(<img\b[^>]*?\ssrc=")([^"]*)(")/g, (match, before, src, after) => {
      if (!src || /^(https?:|data:)/i.test(src)) {
        return match;
      }
      const resolved = resolveRelativeFile(file, src);
      return before + rawFileUrl(config, pkg, resolved) + after;
    });
}

async function renderPage(config, pkg, page, maps) {
  const markdown = await readMarkdown(config, pkg, page.file);
  const clean = markdown.replace(/^\uFEFF/, '');
  const rendered = marked.parse(clean, { gfm: true, breaks: false });
  const processed = normalizeHeadingIds(rendered);

  const baseCtx = { config: config, pkg: pkg, file: page.file, slugByFile: maps.slugByFile };
  const siteHtml = rewriteLinks(processed.html, Object.assign({}, baseCtx, { mode: 'site' }));
  const chmHtml = rewriteLinks(processed.html, Object.assign({}, baseCtx, { mode: 'chm' }));

  return {
    slug: page.slug,
    title: page.title,
    file: page.file,
    headings: processed.headings.filter((heading) => heading.level >= 2 && heading.level <= 3),
    siteHtml: siteHtml,
    chmHtml: chmHtml,
    sourceUrl: repoBlobUrl(config, pkg, page.file),
  };
}

function buildManifest(config, pkg) {
  return {
    id: pkg.id,
    title: pkg.title,
    repoUrl:
      'https://github.com/' + config.repo.owner + '/' + config.repo.name + '/tree/' +
      config.repo.branch + '/' + pkg.id,
    groups: pkg.groups.map((group) => ({
      title: group.title,
      pages: group.pages.map((page) => ({ slug: page.slug, title: page.title })),
    })),
  };
}

async function writeSiteData(pkg, pages, manifest) {
  const outDir = path.join(ROOT, pkg.siteDir, 'docs');
  await fs.mkdir(outDir, { recursive: true });

  const payload = { manifest: manifest, pages: {} };
  pages.forEach((page) => {
    payload.pages[page.slug] = {
      title: page.title,
      sourceUrl: page.sourceUrl,
      headings: page.headings,
      html: page.siteHtml,
    };
  });

  const json = JSON.stringify(payload).replace(/</g, '\\u003c');
  const script =
    '/* 由 tools/build-docs.mjs 生成，请勿手改；文档源为 ' + pkg.id + ' 仓库中的 markdown。 */\n' +
    '(window.SPACE_DOCS = window.SPACE_DOCS || {})["' + pkg.id + '"] = ' + json + ';\n';
  await fs.writeFile(path.join(outDir, 'data.js'), script, 'utf8');
}

function chmPageTemplate(pkg, page, pages, bodyHtml) {
  const index = pages.findIndex((item) => item.slug === page.slug);
  const prev = index > 0 ? pages[index - 1] : null;
  const next = index >= 0 && index < pages.length - 1 ? pages[index + 1] : null;

  const tocLines = page.headings.map((heading) => {
    return '<li class="lvl-' + heading.level + '"><a href="#' + heading.id + '">' +
      escapeHtml(heading.text) + '</a></li>';
  });
  const pageToc = tocLines.length
    ? '<div class="page-toc"><p class="page-toc-title">本页目录</p><ul>' + tocLines.join('') + '</ul></div>'
    : '';

  const prevLink = prev
    ? '<a class="pager-prev" href="' + prev.slug + '.html">← ' + escapeHtml(prev.title) + '</a>'
    : '<span></span>';
  const nextLink = next
    ? '<a class="pager-next" href="' + next.slug + '.html">' + escapeHtml(next.title) + ' →</a>'
    : '<span></span>';

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="UTF-8" />',
    '<meta http-equiv="X-UA-Compatible" content="IE=edge" />',
    '<title>' + escapeHtml(page.title) + ' - ' + escapeHtml(pkg.id) + '</title>',
    '<link rel="stylesheet" href="../assets/help.css" />',
    '</head>',
    '<body>',
    '<div class="doc-head">',
    '  <span class="doc-package">' + escapeHtml(pkg.id) + '</span>',
    '  <a class="doc-source" href="' + page.sourceUrl + '" target="_blank">GitHub 原文</a>',
    '</div>',
    '<h1 class="doc-title">' + escapeHtml(page.title) + '</h1>',
    pageToc,
    '<article class="readme-body">' + bodyHtml + '</article>',
    '<div class="pager">' + prevLink + nextLink + '</div>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function chmTocHtml(pkg, pages, manifest) {
  const groups = manifest.groups.map((group) => {
    const items = group.pages.map((entry) => {
      const page = pages.find((item) => item.slug === entry.slug);
      const headings = page ? page.headings.filter((heading) => heading.level <= 2) : [];
      const children = headings.length
        ? '<ul>' + headings.map((heading) => {
            return '<li class="lvl-' + heading.level + '"><a href="pages/' + page.slug +
              '.html#' + heading.id + '" target="content">' + escapeHtml(heading.text) + '</a></li>';
          }).join('') + '</ul>'
        : '';
      return '<li><a href="pages/' + entry.slug + '" target="content">' +
        escapeHtml(entry.title) + '</a>' + children + '</li>';
    }).join('');
    return '<div class="toc-group"><p class="toc-group-title">' + escapeHtml(group.title) +
      '</p><ul>' + items + '</ul></div>';
  }).join('');

  const script = [
    '(function () {',
    "  var input = document.getElementById('toc-search');",
    '  if (!input) return;',
    "  input.onkeyup = function () {",
    "    var keyword = input.value.toLowerCase();",
    "    var items = document.getElementById('toc-tree').getElementsByTagName('li');",
    '    for (var i = 0; i < items.length; i++) {',
    '      var link = items[i].getElementsByTagName("a")[0];',
    "      var text = link ? link.innerHTML.toLowerCase() : '';",
    "      items[i].style.display = (!keyword || text.indexOf(keyword) >= 0) ? '' : 'none';",
    '    }',
    '  };',
    '})();',
  ].join('\n');

  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="UTF-8" />',
    '<title>' + escapeHtml(pkg.id) + ' 目录</title>',
    '<link rel="stylesheet" href="assets/help.css" />',
    '</head>',
    '<body class="toc-body">',
    '<div class="toc-head">',
    '  <strong>' + escapeHtml(pkg.id) + '</strong>',
    '  <input type="text" id="toc-search" placeholder="筛选标题" />',
    '</div>',
    '<div class="toc-tree" id="toc-tree">' + groups + '</div>',
    '<script>',
    script,
    '</script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function chmIndexHtml(pkg, pages) {
  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="UTF-8" />',
    '<title>' + escapeHtml(pkg.id) + ' 使用文档</title>',
    '</head>',
    '<frameset cols="280,*">',
    '  <frame src="toc.html" name="toc" title="目录" />',
    '  <frame src="pages/' + pages[0].slug + '.html" name="content" title="正文" />',
    '</frameset>',
    '<noframes>',
    '  <body><p>请打开 <a href="pages/' + pages[0].slug + '.html">' + escapeHtml(pkg.id) +
      ' 文档首页</a>。</p></body>',
    '</noframes>',
    '</html>',
    '',
  ].join('\n');
}

function chmProjectFiles(pkg, pages, manifest) {
  const tocItems = [];
  manifest.groups.forEach((group) => {
    tocItems.push('<LI><OBJECT type="text/sitemap"><param name="Name" value="' +
      escapeHtml(group.title) + '"></OBJECT>');
    tocItems.push('<UL>');
    group.pages.forEach((entry) => {
      const page = pages.find((item) => item.slug === entry.slug);
      tocItems.push('<LI><OBJECT type="text/sitemap"><param name="Name" value="' +
        escapeHtml(entry.title) + '"><param name="Local" value="pages/' + entry.slug +
        '.html"></OBJECT>');
      const headings = page ? page.headings.filter((heading) => heading.level <= 2) : [];
      if (headings.length) {
        tocItems.push('<UL>');
        headings.forEach((heading) => {
          tocItems.push('<LI><OBJECT type="text/sitemap"><param name="Name" value="' +
            escapeHtml(heading.text) + '"><param name="Local" value="pages/' + page.slug +
            '.html#' + heading.id + '"></OBJECT></LI>');
        });
        tocItems.push('</UL>');
      }
      tocItems.push('</LI>');
    });
    tocItems.push('</UL>');
    tocItems.push('</LI>');
  });

  const hhc = [
    '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN">',
    '<HTML><HEAD><meta name="GENERATOR" content="tools/build-docs.mjs"></HEAD><BODY>',
    '<OBJECT type="text/site properties"><param name="ImageType" value="Folder">' +
      '<param name="Window Styles" value="0x800025"></OBJECT>',
    '<UL>',
  ].concat(tocItems).concat(['</UL>', '</BODY></HTML>', '']).join('\n');

  const indexItems = pages.map((page) => {
    return '<LI><OBJECT type="text/sitemap"><param name="Name" value="' +
      escapeHtml(page.title) + '"><param name="Local" value="pages/' + page.slug +
      '.html"></OBJECT></LI>';
  });
  const hhk = [
    '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN">',
    '<HTML><HEAD><meta name="GENERATOR" content="tools/build-docs.mjs"></HEAD><BODY>',
    '<UL>',
  ].concat(indexItems).concat(['</UL>', '</BODY></HTML>', '']).join('\n');

  const files = ['index.html', 'toc.html', 'assets/help.css', 'help.hhc', 'help.hhk']
    .concat(pages.map((page) => 'pages/' + page.slug + '.html'));
  const hhp = [
    '[OPTIONS]',
    'Compatibility=1.1 or later',
    'Compiled file=' + pkg.id + '.chm',
    'Contents file=help.hhc',
    'Index file=help.hhk',
    'Default topic=pages/' + pages[0].slug + '.html',
    'Default Window=main',
    'Title=' + pkg.id + ' 使用文档',
    'Language=0x804 中文(简体)',
    'Display compile progress=No',
    'Full-text search=Yes',
    'Binary Index=Yes',
    '',
    '[WINDOWS]',
    'main="' + pkg.id + ' 使用文档","help.hhc","help.hhk","pages/' + pages[0].slug +
      '.html","pages/' + pages[0].slug + '.html",,,0x23520,,0x104E,[100,100,900,640],0x0,0x0,0x0',
    '',
    '[FILES]',
  ].concat(files).concat(['', '[INFOTYPES]', '']).join('\n');

  return { hhc: hhc, hhk: hhk, hhp: hhp };
}

function chmCss() {
  return [
    'body { margin: 0; padding: 18px 22px 40px; font-family: "Microsoft YaHei", "Segoe UI", Arial, sans-serif; font-size: 14px; line-height: 1.75; color: #1f2328; background: #fff; }',
    'a { color: #0b62c4; }',
    '.doc-head { font-size: 12px; color: #6e7781; border-bottom: 1px solid #d8dee4; padding-bottom: 6px; margin-bottom: 14px; }',
    '.doc-package { font-weight: bold; }',
    '.doc-source { float: right; }',
    '.doc-title { font-size: 22px; margin: 6px 0 12px; }',
    '.page-toc { border: 1px solid #d8dee4; background: #f6f8fa; padding: 8px 14px; margin: 0 0 18px; font-size: 13px; }',
    '.page-toc-title { margin: 0 0 4px; font-weight: bold; }',
    '.page-toc ul { margin: 0; padding-left: 18px; }',
    '.page-toc li.lvl-3 { margin-left: 14px; }',
    '.page-toc li.lvl-4 { margin-left: 28px; }',
    '.readme-body h1 { font-size: 21px; border-bottom: 1px solid #d8dee4; padding-bottom: 4px; }',
    '.readme-body h2 { font-size: 18px; border-bottom: 1px solid #eaeef2; padding-bottom: 3px; margin-top: 24px; }',
    '.readme-body h3 { font-size: 16px; margin-top: 20px; }',
    '.readme-body h4 { font-size: 14px; margin-top: 16px; }',
    '.readme-body pre { background: #f6f8fa; border: 1px solid #d8dee4; padding: 10px 12px; overflow-x: auto; font-size: 12px; }',
    '.readme-body code { font-family: Consolas, "Courier New", monospace; font-size: 12px; background: #f0f2f4; padding: 1px 4px; }',
    '.readme-body pre code { background: none; padding: 0; }',
    '.readme-body table { border-collapse: collapse; margin: 10px 0; font-size: 13px; }',
    '.readme-body th, .readme-body td { border: 1px solid #d8dee4; padding: 5px 8px; }',
    '.readme-body th { background: #f6f8fa; }',
    '.readme-body blockquote { margin: 10px 0; padding: 2px 12px; border-left: 4px solid #d8dee4; color: #57606a; }',
    '.readme-body img { max-width: 100%; }',
    '.pager { margin-top: 30px; padding-top: 10px; border-top: 1px solid #d8dee4; overflow: hidden; font-size: 13px; }',
    '.pager-prev { float: left; }',
    '.pager-next { float: right; }',
    '.toc-body { padding: 0; font-size: 13px; }',
    '.toc-head { padding: 8px 10px; border-bottom: 1px solid #d8dee4; background: #f6f8fa; }',
    '.toc-head strong { display: block; margin-bottom: 6px; font-size: 13px; }',
    '.toc-head input { width: 100%; box-sizing: border-box; padding: 4px 6px; border: 1px solid #d0d7de; font-size: 12px; }',
    '.toc-tree { padding: 8px 10px 20px; }',
    '.toc-group-title { margin: 12px 0 4px; color: #6e7781; font-size: 11px; letter-spacing: 1px; }',
    '.toc-tree ul { list-style: none; margin: 0; padding-left: 12px; }',
    '.toc-tree > .toc-group > ul { padding-left: 0; }',
    '.toc-tree li { margin: 2px 0; }',
    '.toc-tree li.lvl-3 { margin-left: 10px; font-size: 12px; }',
    '.toc-tree li.lvl-4 { margin-left: 20px; font-size: 12px; }',
    '.toc-tree a { text-decoration: none; color: #24292f; }',
    '.toc-tree a:hover { color: #0b62c4; text-decoration: underline; }',
    '',
  ].join('\n');
}

async function writeChmPackage(pkg, pages, manifest) {
  const outDir = path.join(HELP_ROOT, pkg.id);
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(path.join(outDir, 'pages'), { recursive: true });
  await fs.mkdir(path.join(outDir, 'assets'), { recursive: true });

  for (const page of pages) {
    const html = chmPageTemplate(pkg, page, pages, page.chmHtml);
    await fs.writeFile(path.join(outDir, 'pages', page.slug + '.html'), html, 'utf8');
  }

  await fs.writeFile(path.join(outDir, 'index.html'), chmIndexHtml(pkg, pages), 'utf8');
  await fs.writeFile(path.join(outDir, 'toc.html'), chmTocHtml(pkg, pages, manifest), 'utf8');
  await fs.writeFile(path.join(outDir, 'assets', 'help.css'), chmCss(), 'utf8');

  const project = chmProjectFiles(pkg, pages, manifest);
  await fs.writeFile(path.join(outDir, 'help.hhc'), project.hhc, 'utf8');
  await fs.writeFile(path.join(outDir, 'help.hhk'), project.hhk, 'utf8');
  await fs.writeFile(path.join(outDir, 'help.hhp'), project.hhp, 'utf8');
}

async function buildPackage(config, pkg) {
  const maps = buildSourceMaps(pkg);
  const pages = [];

  for (const group of pkg.groups) {
    for (const page of group.pages) {
      pages.push(await renderPage(config, pkg, page, maps));
    }
  }

  const manifest = buildManifest(config, pkg);
  await writeSiteData(pkg, pages, manifest);
  await writeChmPackage(pkg, pages, manifest);

  const headingCount = pages.reduce((sum, page) => sum + page.headings.length, 0);
  console.log(pkg.id + ': ' + pages.length + ' pages, ' + headingCount + ' headings -> ' +
    pkg.siteDir + '/docs, docs/help/' + pkg.id);
}

async function main() {
  const configPath = path.join(ROOT, 'tools', 'docs.config.json');
  const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
  const packages = config.packages.filter((pkg) => !onlyPackage || pkg.id === onlyPackage);

  if (!packages.length) {
    throw new Error('没有匹配的包：' + onlyPackage);
  }

  for (const pkg of packages) {
    await buildPackage(config, pkg);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

