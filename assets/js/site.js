/* Light Phone Manager — site behaviour. No dependencies. */
(function () {
  "use strict";

  var REPO = "greghare/light-phone-manager";
  var RELEASES_URL = "https://github.com/" + REPO + "/releases/latest";
  var root = document.documentElement;
  root.classList.remove("no-js");

  // ── Optional media (GIFs/videos). If the file isn't there yet, the whole
  //    <figure> quietly disappears, and so does any section that only held those.
  window.lpmMissing = function (el) {
    var fig = el.closest("figure") || el;
    var wrap = fig.closest("[data-hide-if-empty]");
    fig.remove();
    if (wrap && !wrap.querySelector("figure")) wrap.remove();
  };
  function sweepMedia() {
    document.querySelectorAll("figure[data-optional] img").forEach(function (img) {
      if (img.complete && img.naturalWidth === 0) window.lpmMissing(img);
    });
  }

  // ── Nav ──
  var nav = document.querySelector(".nav");
  function onScroll() {
    if (nav) nav.classList.toggle("scrolled", window.scrollY > 8);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  var toggle = document.querySelector(".nav-toggle");
  var links = document.querySelector(".nav-links");
  if (toggle && links) {
    toggle.addEventListener("click", function () {
      var open = links.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    links.addEventListener("click", function (e) {
      if (e.target.closest("a")) links.classList.remove("open");
    });
  }

  // ── Reveal on scroll ──
  var reveals = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && reveals.length) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) {
            en.target.classList.add("in");
            io.unobserve(en.target);
          }
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
    );
    reveals.forEach(function (el) { io.observe(el); });
  } else {
    reveals.forEach(function (el) { el.classList.add("in"); });
  }

  window.addEventListener("DOMContentLoaded", function () {
    sweepMedia();
    requestAnimationFrame(function () { root.classList.add("loaded"); });
  });
  window.addEventListener("load", sweepMedia);

  // ── Downloads: find the latest GitHub Release and point the buttons at the right file ──
  var BASE = root.getAttribute("data-base") || "";
  var ICON_DL = '<svg class="ic" aria-hidden="true"><use href="' + BASE + 'assets/img/icons.svg#i-download"/></svg>';

  function detectOS() {
    var ua = navigator.userAgent || "";
    var plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    var touch = navigator.maxTouchPoints > 1;
    if (/Android|iPhone|iPad|iPod/i.test(ua)) return "mobile";
    if (/mac/i.test(plat + " " + ua)) return touch ? "mobile" : "mac"; // iPadOS reports "Mac"
    if (/win/i.test(plat) || /Windows/.test(ua)) return "windows";
    if (/linux|x11|cros/i.test(plat + " " + ua)) return "linux";
    return null;
  }

  // Best-effort CPU architecture: "arm64" or "x64".
  function detectArch(os) {
    var done = function (v) { return Promise.resolve(v); };
    if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
      return navigator.userAgentData
        .getHighEntropyValues(["architecture"])
        .then(function (v) { return v.architecture === "arm" ? "arm64" : "x64"; })
        .catch(function () { return fallback(); });
    }
    return done(fallback());
    function fallback() {
      if (os === "mac") {
        // No Client Hints (Safari/Firefox): an Intel Mac reports an Intel GPU, an Apple Silicon one doesn't.
        try {
          var gl = document.createElement("canvas").getContext("webgl");
          var ext = gl && gl.getExtension("WEBGL_debug_renderer_info");
          var r = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
          if (/intel|amd|radeon|nvidia/i.test(r)) return "x64";
          return "arm64";
        } catch (e) {
          return "arm64";
        }
      }
      return /arm|aarch64/i.test(navigator.userAgent || "") ? "arm64" : "x64";
    }
  }

  function classify(a) {
    var n = a.name.toLowerCase(), os = null, kind = "";
    if (/\.exe$/.test(n)) { os = "windows"; kind = "Installer (.exe)"; }
    else if (/\.dmg$/.test(n)) { os = "mac"; kind = "Disk image (.dmg)"; }
    else if (/\.appimage$/.test(n)) { os = "linux"; kind = "AppImage"; }
    else if (/\.deb$/.test(n)) { os = "linux"; kind = "Debian package (.deb)"; }
    else return null;
    var arch = /arm64|aarch64/.test(n) ? "arm64" : "x64";
    return { os: os, arch: arch, kind: kind, name: a.name, url: a.browser_download_url, size: a.size };
  }

  function mb(bytes) { return bytes ? Math.round(bytes / 1048576) + " MB" : ""; }
  var OS_NAME = { windows: "Windows", mac: "macOS", linux: "Linux" };
  var ARCH_NAME = {
    windows: { x64: "64-bit (Intel/AMD)", arm64: "ARM64" },
    mac: { x64: "Intel", arm64: "Apple Silicon" },
    linux: { x64: "x86_64", arm64: "ARM64" }
  };

  function pick(assets, os, arch) {
    var list = assets.filter(function (a) { return a.os === os; });
    if (!list.length) return null;
    var exact = list.filter(function (a) { return a.arch === arch; });
    // Prefer AppImage over .deb on Linux for the one-click button.
    var pool = exact.length ? exact : list;
    pool.sort(function (a, b) { return (/appimage/i.test(b.name) ? 1 : 0) - (/appimage/i.test(a.name) ? 1 : 0); });
    return pool[0];
  }

  function applyRelease(rel, os, arch) {
    var assets = (rel.assets || []).map(classify).filter(Boolean);
    var tag = rel.tag_name || "";
    var ver = tag.replace(/^v/, "");

    document.querySelectorAll("[data-version]").forEach(function (el) { el.textContent = tag; });

    // Main download buttons
    var best = os && os !== "mobile" ? pick(assets, os, arch) : null;
    document.querySelectorAll("[data-dl]").forEach(function (a) {
      var title = a.querySelector("[data-dl-title]");
      var meta = a.querySelector("[data-dl-meta]");
      if (best) {
        a.href = best.url;
        a.setAttribute("download", "");
        if (title) title.textContent = "Download for " + OS_NAME[os];
        if (meta) meta.textContent = [tag, ARCH_NAME[os][best.arch], mb(best.size)].filter(Boolean).join(" · ");
      } else if (os === "mobile") {
        if (title) title.textContent = "Download for your computer";
        if (meta) meta.textContent = tag + " · Windows, macOS and Linux";
      } else {
        if (title) title.textContent = "Download the latest release";
        if (meta) meta.textContent = tag + (assets.length ? " · Windows, macOS and Linux" : "");
      }
    });
    document.querySelectorAll("[data-dl-sub]").forEach(function (el) {
      el.textContent = best ? "Other platforms below" : "";
    });

    // Platform cards
    ["windows", "mac", "linux"].forEach(function (key) {
      var box = document.querySelector('[data-os-list="' + key + '"]');
      if (!box) return;
      var mine = assets.filter(function (a) { return a.os === key; });
      if (!mine.length) return; // leave the static "view releases" fallback in place
      mine.sort(function (a, b) {
        return (a.arch === b.arch ? 0 : a.arch === "x64" ? -1 : 1) || a.kind.localeCompare(b.kind);
      });
      box.innerHTML = "";
      mine.forEach(function (a) {
        var el = document.createElement("a");
        el.className = "dl-link";
        el.href = a.url;
        el.setAttribute("download", "");
        el.innerHTML =
          '<span class="dl-name">' + ARCH_NAME[key][a.arch] + "<small>" + a.kind + '</small></span><span class="dl-side"><small>' + mb(a.size) + "</small>" + ICON_DL + "</span>";
        box.appendChild(el);
      });
    });
    if (os && os !== "mobile") {
      var card = document.querySelector('[data-os-card="' + os + '"]');
      if (card) {
        card.classList.add("is-current");
        var b = card.querySelector("[data-your-badge]");
        if (b) b.hidden = false;
      }
    }
    if (ver) root.setAttribute("data-release", ver);
  }

  function loadRelease() {
    if (!document.querySelector("[data-dl], [data-os-list]")) return;
    var os = detectOS();
    var cacheKey = "lpm-release-v1";
    var cached = null;
    try { cached = JSON.parse(sessionStorage.getItem(cacheKey) || "null"); } catch (e) {}
    var relP =
      cached && Date.now() - cached.t < 600000
        ? Promise.resolve(cached.rel)
        : fetch("https://api.github.com/repos/" + REPO + "/releases/latest", { headers: { Accept: "application/vnd.github+json" } })
            .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
            .then(function (rel) {
              var slim = { tag_name: rel.tag_name, assets: (rel.assets || []).map(function (a) { return { name: a.name, size: a.size, browser_download_url: a.browser_download_url }; }) };
              try { sessionStorage.setItem(cacheKey, JSON.stringify({ t: Date.now(), rel: slim })); } catch (e) {}
              return slim;
            });
    Promise.all([relP, os && os !== "mobile" ? detectArch(os) : Promise.resolve("x64")])
      .then(function (r) { applyRelease(r[0], os, r[1]); })
      .catch(function () {
        // API unreachable or rate-limited: the buttons keep pointing at the releases page, which always works.
        document.querySelectorAll("[data-dl]").forEach(function (a) { a.href = RELEASES_URL; });
      });
  }
  loadRelease();

  // ── Docs ──
  var sidebar = document.querySelector(".sidebar");
  if (sidebar) {
    var sideLinks = Array.prototype.slice.call(sidebar.querySelectorAll(".side-group a[href^='#']"));
    var topics = Array.prototype.slice.call(document.querySelectorAll("section.topic[id]"));

    // heading anchors
    document.querySelectorAll(".doc section.topic > h2, .doc h3[id]").forEach(function (h) {
      var id = h.id || (h.parentElement && h.parentElement.id);
      if (!id) return;
      var a = document.createElement("a");
      a.className = "anchor";
      a.href = "#" + id;
      a.setAttribute("aria-label", "Link to this section");
      a.textContent = "#";
      h.appendChild(a);
    });

    // scrollspy
    function setActive(id) {
      sideLinks.forEach(function (a) {
        var on = a.getAttribute("href") === "#" + id;
        a.classList.toggle("active", on);
        if (on) {
          a.setAttribute("aria-current", "true");
          var r = a.getBoundingClientRect(), s = sidebar.getBoundingClientRect();
          if (r.top < s.top + 80 || r.bottom > s.bottom - 40) a.scrollIntoView({ block: "center" });
        } else a.removeAttribute("aria-current");
      });
    }
    function spy() {
      var y = window.scrollY + 140, cur = topics[0];
      for (var i = 0; i < topics.length; i++) if (topics[i].offsetTop <= y) cur = topics[i];
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) cur = topics[topics.length - 1];
      if (cur) setActive(cur.id);
    }
    var ticking = false;
    window.addEventListener("scroll", function () {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () { spy(); ticking = false; });
    }, { passive: true });
    window.addEventListener("load", spy);
    spy();

    // search
    var input = document.querySelector(".side-search input");
    var empty = document.querySelector(".side-empty");
    if (input) {
      input.addEventListener("input", function () {
        var q = input.value.trim().toLowerCase(), any = false;
        sideLinks.forEach(function (a) {
          var hay = (a.textContent + " " + (a.getAttribute("data-kw") || "")).toLowerCase();
          var show = !q || hay.indexOf(q) !== -1;
          a.style.display = show ? "" : "none";
          if (show) any = true;
        });
        sidebar.querySelectorAll(".side-group").forEach(function (g) {
          var vis = Array.prototype.some.call(g.querySelectorAll("a"), function (a) { return a.style.display !== "none"; });
          g.style.display = vis ? "" : "none";
        });
        if (empty) empty.style.display = any ? "none" : "block";
      });
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          var first = sideLinks.filter(function (a) { return a.style.display !== "none"; })[0];
          if (first) { first.click(); input.blur(); }
        }
        if (e.key === "Escape") { input.value = ""; input.dispatchEvent(new Event("input")); input.blur(); }
      });
      document.addEventListener("keydown", function (e) {
        if (e.key === "/" && !/input|textarea/i.test((document.activeElement || {}).tagName || "")) {
          e.preventDefault();
          if (window.innerWidth <= 820) sidebar.classList.add("open");
          input.focus();
        }
      });
    }

    // mobile drawer
    var menuBtn = document.querySelector(".menu-btn");
    if (menuBtn) {
      menuBtn.addEventListener("click", function () { sidebar.classList.toggle("open"); });
      sidebar.addEventListener("click", function (e) { if (e.target.closest("a")) sidebar.classList.remove("open"); });
      document.addEventListener("click", function (e) {
        if (sidebar.classList.contains("open") && !e.target.closest(".sidebar") && !e.target.closest(".menu-btn")) sidebar.classList.remove("open");
      });
    }
  }

  // copy buttons
  document.querySelectorAll(".codeblock .copy").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var pre = btn.parentElement.querySelector("pre");
      var text = pre.innerText.replace(/^\$ /gm, "");
      var done = function () { btn.textContent = "Copied"; setTimeout(function () { btn.textContent = "Copy"; }, 1600); };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () {});
    });
  });
})();
