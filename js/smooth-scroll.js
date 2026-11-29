async function initSmoothScroll() {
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
      lenis.scrollTo(target, { offset: -84 });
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
