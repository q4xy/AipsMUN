# AIPS MUN 2026 — Implementation & Changelog Summary

This document provides a comprehensive overview of all architectural improvements, design enhancements, bug fixes, and feature additions implemented across the **AIPS MUN 2026** web portal.

---

## 1. Overview of Changes

| Category | Key Changes | Impact / Result |
| :--- | :--- | :--- |
| **Top Navigation Bar** | Compact 54px height, dark glassmorphism, removed hamburger button on desktop, crisp typography, "AIPS MUN 2026" branding, and quick pill registration button. | Clean, modern PEC Hacks-inspired aesthetic with instantaneous navigation access. |
| **Scrolling & Parallax** | Integrated Lenis smooth momentum scrolling (`lenis.min.js`) and hero-to-intro parallax drift transition. | Ultra-smooth 60fps scrolling experience without jarring page jumps. |
| **FAQ Accordion** | Added 10 researched Google Model UN questions with accessible interactive dropdown accordion. | Delegates and faculty get instant answers to common questions about rules, dress code, caucuses, and AI policy. |
| **Emblem Replacement** | Replaced placeholder emblems with the official high-resolution gold UN laurel crest (`image-removebg-preview (4).png`). | Displayed prominently in `#conference-intro` and `#register` with radiant golden glow. |
| **Artifact & Bug Fixes** | Completely eliminated custom cursor stuck ring/dot (`.cursor-ring`) and green fluid plumes (`fluid-background.js`). | Solved visual glitches; native OS cursor restored and smoke clouds removed. |
| **Celestial Background** | Centered `Gemini_Generated_Image_29asvm29asvm29as.png` watermark with dim light (`opacity: 0.16`) and animated dynamic constellation canvas. | Atmospheric, premium diplomatic aesthetic that remains legible and elegant. |
| **No-Slide Card Redesign** | Stripped boxed slide backgrounds, borders, and shadows from `.sec-letter-card` and `.intro-mark`. | Perfectly matched user reference: photo on left with rounded corners and caption, text on right directly over cosmic background. Constellations strictly stay behind cards. |

---

## 2. Detailed Technical Breakdown

### 2.1. Top Navigation Bar (PEC Hacks Style)
- **Compact Height:** Fixed to `54px` (previously over 80px), maximizing screen real estate for hero and content.
- **Glassmorphism:** `rgba(4, 8, 20, 0.9)` with `backdrop-filter: blur(20px)` and subtle `1px solid rgba(255, 255, 255, 0.09)` bottom border.
- **Clean Desktop Menu:** Removed the mobile hamburger icon (`=`) on laptop and desktop screens, displaying the full link set:
  - `About`, `Committees`, `Secretariat`, `Chairpersons`, `Schedule`, `Timeline`, `FAQs`, and the high-contrast `Register` pill button.
- **Synchronized Across Pages:** Applied equally to both `index.html` and `timeline.html`.

### 2.2. Global Smooth Scrolling & Hero Parallax
- **Lenis Integration:** Imported `lenis.min.js` and initialized continuous requestAnimationFrame loop in `effects.js`.
- **Anchor Offset:** Configured smooth anchor target scrolling with a `65px` navbar clearance offset.
- **Parallax Scroll Effect:** Added subtle ambient transform translations to `.hero-bg-photo` and hero text clusters as the user scrolls into the conference intro section.

### 2.3. Researched Model UN FAQ Dropdown Section
Located directly above the footer (`#faqs`), featuring 10 top-queried Model UN questions:
1. **What is a Model United Nations (MUN) conference?** — Parliamentary simulation fundamentals.
2. **Do I need prior MUN or debating experience to participate?** — Inclusive guidance for first-time and seasoned delegates.
3. **What is the dress code for AIPS MUN 2026?** — Western formal and diplomatic attire guidelines.
4. **What are the committees and agendas for this edition?** — UNSC, ECOSOC, CCC, and IPC overview.
5. **What is a Position Paper and is it mandatory?** — Submission standards, research synthesis, and formatting.
6. **Can I use AI tools (ChatGPT, Gemini) to write my speeches or resolutions?** — Explicit strict ban on AI-generated submissions.
7. **What are Moderated and Unmoderated Caucuses?** — Explaining formal speaker lists vs. informal lobbying blocs.
8. **How are awards and delegate recognitions evaluated?** — Best Delegate, High Commendation, Special Mention criteria.
9. **What should I bring on the day of the conference?** — Working materials, notepad, research binder, identification.
10. **How do I register and what is the registration deadline?** — Direct link to registration protocol and cutoff dates.
- **Accordion Interaction:** Accessible ARIA attributes (`aria-expanded`, `aria-controls`), single-click expansion with auto-closing siblings, and animated rotating indicator glyph (`+` to `×`).

### 2.4. UN Emblem Asset Replacement
- **File:** `image-removebg-preview (4).png` (Gold UN globe with laurel wreath).
- **Placement:**
  - Integrated into `#conference-intro .intro-mark img` with enhanced drop shadow: `drop-shadow(0 0 30px rgba(212, 175, 55, 0.55))`.
  - Integrated into `#register .portal-crest img` as the formal accreditation crest.

### 2.5. Elimination of Visual Artifacts
- **Custom Cursor Glitch:** The previous custom cursor script (`.cursor-dot`, `.cursor-ring`, `.cursor-ripple`) defaulted to coordinates `(0, 0)` upon loading and left a static yellow ring `(o)` visible on the page.
  - *Fix:* Removed the custom cursor creation and listener code from `effects.js`. Added `display: none !important;` in both `style.css` and `atelier.css`, restoring the clean default browser cursor.
- **Green Smoke Plumes:** The WebGL fluid simulation (`fluid-background.js`) was rendering intrusive green fluid clouds over the parliamentary debate photo and conference content.
  - *Fix:* Removed `<canvas id="fluidCanvas">` from `index.html` and disabled `fluid-background.js`.

### 2.6. Celestial Background & Constellations (No Overlap on Cards)
- **AIPS Crest Watermark:** `Gemini_Generated_Image_29asvm29asvm29as.png` is rendered in `.aips-watermark-emblem` at `opacity: 0.16` with dim light and ambient golden radiance (`filter: drop-shadow(0 0 50px rgba(212, 175, 55, 0.22))`).
- **Interactive Constellation Canvas:** Delicate gold (`#f3d78a`) and star-blue (`#d7e6ff`) nodes drift and form dynamic constellation linkages that softly track pointer motion.
- **Strict Z-Index Hierarchy:**
  - Background container (`.aips-celestial-bg`): `z-index: 0; pointer-events: none;`
  - Constellation canvas (`#constellationCanvas`): `z-index: 1;`
  - Content host (`main.page-host`, `.content-wrap`): `position: relative; z-index: 5;`
  - Cards, images, and text: `position: relative; z-index: 10;`
  - *Result:* Constellation lines and stars remain strictly behind all cards, images, and text.

### 2.7. Removal of Boxed "Slides" (Secretary-General / Delegation Section)
- **Original Problem:** The Secretary-General communique was enclosed in a heavy, opaque bordered box (`.sec-letter-card`) with an "OFFICIAL COMMUNIQUE" header ribbon, creating an undesirable "slide" appearance.
- **Redesign (matching user uploaded reference):**
  - **Container:** Set `.sec-letter-card` to `background: transparent !important; border: none !important; box-shadow: none !important; padding: 0 !important;`.
  - **Pseudo-element:** Hidden `.sec-letter-card::before` permanently (`display: none !important;`).
  - **Assembly Hall Photo:** Rounded corners (`16px`), subtle gold border (`rgba(212, 175, 55, 0.28)`), bottom gradient shading, and gold uppercase caption:
    `DIPLOMATIC DEBATE IN A PARLIAMENTARY ASSEMBLY`
  - **Delegation Typography:**
    - Main Heading: **Delegation** (serif, 3rem, bold white).
    - Sub-eyebrow: **OFFICE OF THE SECRETARY-GENERAL** (gold uppercase, letter-spaced).
    - Communique Body: Three high-readability paragraphs directly over the dark cosmic backdrop.
    - Signatures: Side-by-side diplomatic signatures for **Lakshmi Praba** (*Secretary-General*) and **Raheesh** (*Deputy Secretary-General*).
  - **Conference Intro:** Removed the duplicate photo background from `.intro-mark`, allowing the UN emblem to float with clarity.

---

## 3. Modified Files Summary

| File Path | Description of Edits |
| :--- | :--- |
| `index.html` | Updated navbar topics & layout; replaced image paths with `image-removebg-preview (4).png`; removed fluid canvas; added FAQ accordion section; updated Delegation markup. |
| `atelier.css` | Styled compact navbar; configured celestial background with dim light crest; removed slide card borders and backgrounds from `.sec-letter-card` and `.intro-mark`; ensured background z-index is strictly behind content; hidden cursor elements. |
| `style.css` | Removed `.sec-letter-card` card background gradients and borders; permanently disabled `.cursor-dot`, `.cursor-ring`, and `.cursor-ripple`. |
| `effects.js` | Removed custom cursor logic; maintained constellation canvas engine; integrated Lenis smooth momentum scrolling; implemented FAQ accordion toggle script. |
| `timeline.html` | Aligned navigation bar with the updated compact PEC Hacks style. |
| `lenis.min.js` | Standalone Lenis smooth scrolling library. |

---

## 4. Project Checklist & TODO Roadmap

### Completed Tasks
- [x] **Compact 54px Navbar:** Rebuilt top bar with dark glassmorphism, PEC Hacks styling, and crisp typography.
- [x] **Desktop Navigation:** Removed mobile hamburger button (`=`) on laptop/desktop screens in favor of direct horizontal links.
- [x] **Smooth Momentum Scrolling:** Integrated Lenis 1.0.33 engine across all pages with navbar scroll-margin offset.
- [x] **Hero Parallax Drift:** Added smooth parallax translation effect for the hero media layer when scrolling into `#conference-intro`.
- [x] **Researched MUN FAQ Accordion:** Created 10 researched Model UN FAQ items with interactive animated accordion dropdowns.
- [x] **Official UN Emblem Integration:** Replaced placeholder images with the transparent gold UN laurel crest (`image-removebg-preview (4).png`).
- [x] **Artifact Elimination (Yellow Ring):** Permanently removed custom cursor logic to eliminate corner ring artifacts.
- [x] **Smoke Plume Removal:** Removed WebGL fluid simulation canvas and scripts to eliminate green cloud overlaps.
- [x] **Celestial Background with Dim Light:** Centered `Gemini_Generated_Image_29asvm29asvm29as.png` watermark with dim light (`opacity: 0.16`) and animated dynamic constellation canvas.
- [x] **Constellation Stacking Context:** Ensured constellation canvas sits on background layer (`z-index: 1`) so it strictly never overlaps cards or text.
- [x] **Removed Card "Slides":** Stripped box container backgrounds, borders, and shadows from `.sec-letter-card` and `.intro-mark`.
- [x] **Delegation Section Redesign:** Styled parliamentary debate photo on the left with rounded corners and caption, and clean communique typography on the right directly over the cosmic background.
- [x] **Subpage Consistency:** Synchronized navbar, background styling, and smooth scrolling across `timeline.html`.

---

### Upcoming Tasks & Roadmap
- [ ] **Registration Endpoint Integration:** Connect Google Forms / webhook / backend API to the registration form (`#register`).
- [ ] **Committee Background Guides (BGs):** Add downloadable PDF study guide links for UNSC, ECOSOC, CCC, and IPC.
- [ ] **Official Secretariat & EB Photos:** Replace placeholder member portraits with confirmed Executive Board photographs.
- [ ] **Campus Venue & Room Map:** Embed interactive campus floor plan or directional guide for delegate committee rooms at Alwin International Public School.
- [ ] **Country Matrix & Allocation Sheet:** Publish downloadable or viewable matrix of allotted country delegations per committee.
- [ ] **Delegate Resource Pack:** Provide downloadable Rules of Procedure (ROP) cheat sheet, resolution writing templates, and position paper guidelines.
- [ ] **Asset Optimization:** Convert heavy `.png` and `.jpg` image assets to modern `.webp` format for enhanced mobile performance.
- [ ] **Cross-Browser Verification:** Test smooth scrolling and background rendering across Safari iOS, Safari macOS, Firefox, and Chromium browsers.

---

*Prepared for Alwin International Public School Model United Nations (AIPS MUN 2026).*
