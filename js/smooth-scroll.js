async function initSmoothScroll() {
  const header = document.querySelector(".site-header-wrap");
  if (header) {
    const syncHeaderOffset = () => document.documentElement.style.setProperty("--header-scroll-offset", `${header.getBoundingClientRect().bottom + 12}px`);
    syncHeaderOffset();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(syncHeaderOffset).observe(header);
  }
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  try {
    const mod = await import("/assets/vendor/lenis.mjs");
    const Lenis = mod.default || mod.Lenis;
    if (!Lenis) return;

    const lenis = new Lenis({
      duration: 1.05,
      smoothWheel: true,
      syncTouch: false,
    });

    window.__rcmsLenis = lenis;

    function raf(time) {
      lenis.raf(time);
      requestAnimationFrame(raf);
    }
    requestAnimationFrame(raf);

    document.addEventListener("click", (e) => {
      const link = e.target.closest('a[href^="#"]');
      if (!link) return;
      const href = link.getAttribute("href") || "";
      if (href === "#" || href.startsWith("#/")) return;
      const target = document.getElementById(href.slice(1));
      if (!target) return;
      e.preventDefault();
      const headerBottom = document.querySelector(".site-header-wrap")?.getBoundingClientRect().bottom || 72;
      lenis.scrollTo(target, { offset: -(headerBottom + 12) });
    });
  } catch {
    document.addEventListener("click", (e) => {
      const link = e.target.closest('a[href^="#"]');
      if (!link) return;
      const href = link.getAttribute("href") || "";
      if (href === "#" || href.startsWith("#/")) return;
      const target = document.getElementById(href.slice(1));
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
}

initSmoothScroll();
