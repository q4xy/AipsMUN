(() => {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const mobileNavigation = window.matchMedia("(max-width: 680px)");
  const compactNavigation = window.matchMedia("(max-width: 1100px)");
  const cursorDot = document.querySelector(".cursor-dot");

  if (cursorDot && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    window.addEventListener("pointermove", event => {
      if (event.pointerType !== "mouse") return;
      cursorDot.style.transform = `translate3d(${event.clientX}px, ${event.clientY}px, 0) translate(-50%, -50%)`;
      cursorDot.classList.add("is-visible");
    }, { passive: true });

    window.addEventListener("pointerleave", () => {
      cursorDot.classList.remove("is-visible");
    }, { passive: true });
  }

  /* ==============================================================================
     1. MINIMAL DESKTOP CURSOR DOT
     ============================================================================== */

  /* ==============================================================================
     2. CONSTELLATION CANVAS ENGINE
     "blend and use some constellations like that IT WILL BE GOOD RATHER THAN PLAIN BG"
     ============================================================================== */
  const constellationCanvas = document.getElementById("constellationCanvas");
  if (constellationCanvas && !reducedMotion.matches) {
    const ctx = constellationCanvas.getContext("2d");
    let width = 0;
    let height = 0;
    let stars = [];
    const mouse = { x: -1000, y: -1000, active: false };

    function resize() {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      constellationCanvas.width = width * dpr;
      constellationCanvas.height = height * dpr;
      ctx.scale(dpr, dpr);
      createStars();
    }

    function createStars() {
      stars = [];
      const count = Math.min(130, Math.max(50, Math.floor((width * height) / 12000)));
      for (let i = 0; i < count; i++) {
        const isGold = Math.random() < 0.28;
        stars.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.35,
          vy: (Math.random() - 0.5) * 0.35,
          radius: Math.random() * 1.1 + 0.9,
          baseAlpha: Math.random() * 0.45 + 0.45,
          twinkleSpeed: Math.random() * 0.02 + 0.008,
          twinklePhase: Math.random() * Math.PI * 2,
          isGold: isGold
        });
      }
    }

    window.addEventListener("resize", resize, { passive: true });
    resize();

    window.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.active = true;
    }, { passive: true });

    window.addEventListener("pointerleave", () => {
      mouse.active = false;
    }, { passive: true });

    let lastTime = 0;
    function renderConstellations(time) {
      ctx.clearRect(0, 0, width, height);

      // Update & Draw stars
      for (let i = 0; i < stars.length; i++) {
        const star = stars[i];
        star.x += star.vx;
        star.y += star.vy;

        if (star.x < -10) star.x = width + 10;
        else if (star.x > width + 10) star.x = -10;
        if (star.y < -10) star.y = height + 10;
        else if (star.y > height + 10) star.y = -10;

        const alpha = star.baseAlpha + Math.sin(time * star.twinkleSpeed + star.twinklePhase) * 0.25;
        const clampedAlpha = Math.max(0.12, Math.min(1, alpha));

        ctx.beginPath();
        ctx.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
        ctx.fillStyle = star.isGold
          ? `rgba(243, 215, 138, ${clampedAlpha})`
          : `rgba(215, 230, 255, ${clampedAlpha})`;
        ctx.fill();

        // Connect nearby stars with constellation lines
        for (let j = i + 1; j < stars.length; j++) {
          const s2 = stars[j];
          const dx = star.x - s2.x;
          const dy = star.y - s2.y;
          const distSq = dx * dx + dy * dy;
          const maxDist = 115;
          if (distSq < maxDist * maxDist) {
            const dist = Math.sqrt(distSq);
            const lineAlpha = (1 - dist / maxDist) * 0.34 * Math.min(clampedAlpha, s2.baseAlpha);
            ctx.beginPath();
            ctx.moveTo(star.x, star.y);
            ctx.lineTo(s2.x, s2.y);
            ctx.strokeStyle = (star.isGold || s2.isGold)
              ? `rgba(212, 175, 55, ${lineAlpha})`
              : `rgba(160, 195, 255, ${lineAlpha})`;
            ctx.lineWidth = 0.75;
            ctx.stroke();
          }
        }

        // Connect to pointer when nearby
        if (mouse.active) {
          const mdx = star.x - mouse.x;
          const mdy = star.y - mouse.y;
          const mDistSq = mdx * mdx + mdy * mdy;
          const mMaxDist = 110;
          if (mDistSq < mMaxDist * mMaxDist) {
            const mDist = Math.sqrt(mDistSq);
            const mAlpha = (1 - mDist / mMaxDist) * 0.24;
            ctx.beginPath();
            ctx.moveTo(star.x, star.y);
            ctx.lineTo(mouse.x, mouse.y);
            ctx.strokeStyle = `rgba(243, 215, 138, ${mAlpha})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }

      requestAnimationFrame(renderConstellations);
    }
    requestAnimationFrame(renderConstellations);
  }

  /* ==============================================================================
     3. LENIS SMOOTH MOMENTUM SCROLL ENGINE
     "add smooth scroll though all page"
     ============================================================================== */
  let lenisInstance = null;
  if (typeof Lenis !== "undefined" && !reducedMotion.matches) {
    lenisInstance = new Lenis({
      duration: 1.25,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      orientation: "vertical",
      gestureOrientation: "vertical",
      smoothWheel: true,
      wheelMultiplier: 1.0,
      smoothTouch: false
    });

    function raf(time) {
      lenisInstance.raf(time);
      requestAnimationFrame(raf);
    }
    requestAnimationFrame(raf);
  }

  const modalScrollObserver = new MutationObserver(() => {
    const modalIsOpen = document.querySelector(".modal-veil.open, dialog[open]");
    if (modalIsOpen) lenisInstance?.stop();
    else lenisInstance?.start();
  });
  document.querySelectorAll(".modal-veil, dialog").forEach(modal => {
    modalScrollObserver.observe(modal, { attributes: true, attributeFilter: ["class", "open"] });
  });

  /* ==============================================================================
     4. PARALLAX SCROLL (HERO TO NEXT SECTION)
     "i need parallax scroll for the hero page to next page of hero page add a smooth scrool transition"
     ============================================================================== */
  const heroMedia = document.querySelector(".hero-bg-media");
  const heroContent = document.querySelector(".hero-pixel-wrap");
  const aipsWatermark = document.getElementById("aipsWatermark");
  const confIntroSection = document.getElementById("conference-intro");
  const sectionParallaxLayers = [...document.querySelectorAll(
    ".letter-photo-emblem img, .leadership-card-photo"
  )];
  const visibleParallaxLayers = new Set();
  let parallaxFrame = 0;

  function updateScrollProgress(scrollY = window.scrollY) {
    const scrollableHeight = document.documentElement.scrollHeight - window.innerHeight;
    const progress = scrollableHeight > 0 ? Math.min(1, Math.max(0, scrollY / scrollableHeight)) : 0;
    document.documentElement.style.setProperty("--scroll-progress", progress.toFixed(4));
  }

  function handleParallax(scrollY) {
    if (reducedMotion.matches) return;

    // Parallax on hero photo background (moves slower down, subtle zoom)
    if (heroMedia) {
      const mediaTranslate = scrollY * 0.42;
      const mediaScale = 1 + Math.min(0.12, scrollY * 0.0003);
      heroMedia.style.transform = `translate3d(0, ${mediaTranslate}px, 0) scale(${mediaScale})`;
    }

    // Parallax & fade on hero content
    if (heroContent) {
      const contentTranslate = scrollY * 0.22;
      const opacity = Math.max(0, 1 - scrollY / 680);
      heroContent.style.transform = `translate3d(0, ${contentTranslate}px, 0)`;
      heroContent.style.opacity = opacity.toFixed(3);
    }

    // Parallax on centered AIPS emblem background
    if (aipsWatermark) {
      const watermarkTranslate = scrollY * 0.12;
      aipsWatermark.style.transform = `translate3d(-50%, calc(-50% + ${watermarkTranslate}px), 0)`;
    }

    // Smooth gliding lift on conference intro section
    if (confIntroSection && scrollY < window.innerHeight) {
      const lift = Math.max(-25, (scrollY - window.innerHeight * 0.3) * -0.06);
      confIntroSection.style.transform = `translate3d(0, ${lift}px, 0)`;
    } else if (confIntroSection) {
      confIntroSection.style.transform = "translate3d(0, 0, 0)";
    }
  }

  if (lenisInstance) {
    lenisInstance.on("scroll", ({ scroll }) => {
      updateScrollProgress(scroll);
      handleParallax(scroll);
      scheduleSectionParallax();
    });
  } else {
    window.addEventListener("scroll", () => {
      updateScrollProgress(window.scrollY);
      handleParallax(window.scrollY);
      scheduleSectionParallax();
    }, { passive: true });
  }

  updateScrollProgress();
  window.addEventListener("resize", () => updateScrollProgress(), { passive: true });

  function updateSectionParallax() {
    parallaxFrame = 0;
    if (reducedMotion.matches || mobileNavigation.matches) {
      visibleParallaxLayers.forEach(layer => layer.style.removeProperty("--scroll-parallax-y"));
      return;
    }

    visibleParallaxLayers.forEach(layer => {
      const bounds = layer.getBoundingClientRect();
      const distanceFromCenter = bounds.top + bounds.height / 2 - window.innerHeight / 2;
      const offset = Math.max(-14, Math.min(14, distanceFromCenter * -0.035));
      layer.style.setProperty("--scroll-parallax-y", `${offset.toFixed(1)}px`);
    });
  }

  function scheduleSectionParallax() {
    if (!parallaxFrame) parallaxFrame = window.requestAnimationFrame(updateSectionParallax);
  }

  window.addEventListener("resize", scheduleSectionParallax, { passive: true });

  // Smooth scroll click handler for all anchor links
  document.querySelectorAll('a[href^="#"]').forEach(link => {
    link.addEventListener("click", event => {
      const targetHash = link.getAttribute("href");
      if (!targetHash || targetHash === "#") return;
      const targetElement = document.querySelector(targetHash);
      if (targetElement) {
        event.preventDefault();
        if (lenisInstance) {
          const headerOffset = document.querySelector(".site-header")?.getBoundingClientRect().height ?? 0;
          lenisInstance.scrollTo(targetElement, { offset: -(headerOffset + 8) });
        } else {
          targetElement.scrollIntoView({
            behavior: reducedMotion.matches ? "auto" : "smooth",
            block: "start"
          });
        }
        try {
          if (window.location.hash !== targetHash) {
            window.history.pushState(null, "", targetHash);
          }
        } catch (_) {}
      }
    });
  });

  /* ==============================================================================
     5. FAQ ACCORDION DROPDOWN ENGINE
     "RESEARCH MUN QUESTIONS PROBABLY THEY ASK ON GOOGLE PUT THERE LIKE DROPDOWN THEY GET ANSWER"
     ============================================================================== */
  const faqTriggers = document.querySelectorAll(".faq-trigger");
  faqTriggers.forEach(trigger => {
    trigger.addEventListener("click", () => {
      const currentItem = trigger.closest(".faq-item");
      if (!currentItem) return;
      const isOpen = currentItem.classList.contains("is-open");

      // Auto close other open items for clean accordion UX
      document.querySelectorAll(".faq-item.is-open").forEach(openItem => {
        if (openItem !== currentItem) {
          openItem.classList.remove("is-open");
          const otherTrigger = openItem.querySelector(".faq-trigger");
          if (otherTrigger) otherTrigger.setAttribute("aria-expanded", "false");
        }
      });

      // Toggle current item
      currentItem.classList.toggle("is-open", !isOpen);
      trigger.setAttribute("aria-expanded", String(!isOpen));
    });
  });

  /* ==============================================================================
     6. MOBILE MENU (IF ON SMALL MOBILE ONLY)
     ============================================================================== */
  const menuButton = document.querySelector(".nav-toggle");
  const menu = document.getElementById("primary-navigation");
  let menuOpen = false;

  function setMenuOpen(open) {
    if (!menuButton || !menu || !compactNavigation.matches) open = false;
    menuOpen = open;
    document.body.classList.toggle("menu-open", open);
    menuButton?.setAttribute("aria-expanded", String(open));
    menuButton?.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
    menu?.setAttribute("aria-hidden", String(!open && compactNavigation.matches));
  }

  if (menuButton && menu) {
    menuButton.addEventListener("click", () => setMenuOpen(!menuOpen));
    menu.addEventListener("click", event => {
      if (compactNavigation.matches && event.target instanceof Element && event.target.closest("a")) {
        setMenuOpen(false);
      }
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && menuOpen) {
        setMenuOpen(false);
        menuButton.focus();
      }
    });
    compactNavigation.addEventListener("change", () => setMenuOpen(false));
    setMenuOpen(false);
  }

  /* ==============================================================================
     7. CARD HOVER LIGHT REFLECTION & SCROLL REVEALS
     ============================================================================== */
  document.querySelectorAll(".portal-box, .sec-letter-card, .comm-card, .chamber-card, .faq-item").forEach(card => {
    card.addEventListener("pointermove", event => {
      const bounds = card.getBoundingClientRect();
      card.style.setProperty("--light-x", `${event.clientX - bounds.left}px`);
      card.style.setProperty("--light-y", `${event.clientY - bounds.top}px`);
    }, { passive: true });
  });

  const sectionTargets = [
    ...document.querySelectorAll(
      ".post-hero-content > section:not(#home), .post-hero-content > .page-section"
    )
  ];

  if ("IntersectionObserver" in window && !reducedMotion.matches) {
    document.documentElement.classList.add("scroll-motion-init");
    const sectionTargetSet = new Set(sectionTargets);
    sectionTargets.forEach(section => {
      section.classList.add(section.id === "conference-intro" ? "reveal-section" : "section-reveal");
    });
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (sectionParallaxLayers.includes(entry.target)) {
          if (entry.isIntersecting) visibleParallaxLayers.add(entry.target);
          else {
            visibleParallaxLayers.delete(entry.target);
            entry.target.style.removeProperty("--scroll-parallax-y");
          }
          scheduleSectionParallax();
          return;
        }

        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          if (sectionTargetSet.has(entry.target)) observer.unobserve(entry.target);
        } else {
          if (sectionTargetSet.has(entry.target)) return;
          const rect = entry.boundingClientRect;
          if (rect.bottom < 0 || rect.top > (window.innerHeight || document.documentElement.clientHeight)) {
            entry.target.classList.remove("is-visible");
          }
        }
      });
    }, {
      threshold: 0.1,
      rootMargin: "0px 0px -40px 0px"
    });

    sectionTargets.forEach(element => observer.observe(element));
    document.querySelectorAll(".reveal-on-scroll").forEach(element => {
      if (element.closest("#home, .hero-section")) return;
      if (sectionTargetSet.has(element)) return;
      element.classList.add("reveal-section");
      observer.observe(element);
    });
    sectionParallaxLayers.forEach(layer => observer.observe(layer));
    window.requestAnimationFrame(() => {
      document.documentElement.classList.remove("scroll-motion-init");
    });
  } else {
    sectionTargets.forEach(element => {
      element.classList.add(element.id === "conference-intro" ? "reveal-section" : "section-reveal");
      element.classList.add("is-visible");
    });
    document.querySelectorAll(".reveal-on-scroll").forEach(element => element.classList.add("is-visible"));
  }
})();
