# Design System Specification — pi-session-memory GitHub Page

> **Design Direction**: Linear-inspired Precision Dark Mode  
> **Reference Lineage**: Developer-tool precision dark surfaces, 1px hairline borders, restrained single-hue indigo accent, crisp negative-tracking display typography, and high-signal terminal/board previews.

---

## 1. Visual Philosophy & Atmosphere

- **Quiet precision over decoration**: Deep obsidian canvas (`#08090A`) with subtle stepped charcoal elevation surfaces (`#0F1011` → `#141517` → `#191A1D`). Never use muddy teal/brown backgrounds or loud neon multi-color gradients.
- **Hairline structure**: Cards and panels are defined by crisp `1px` low-contrast borders (`#23252A` / `rgba(255, 255, 255, 0.08)`), not heavy drop shadows.
- **Single restrained accent**: Use Linear Indigo (`#5E6AD2`, hover `#717CE4`) exclusively for primary CTAs, active markers, and key focus states. Reserve semantic green (`#27A644` / `#4ADE80`) strictly for live/running/verified indicators and amber (`#F59E0B`) strictly for Star / highlight badges.
- **Product-first density**: Every section must communicate concrete Pi developer workflows (CLI commands, `[SESSION TASK BOARD]`, `worktree: true`, `followUp` callbacks) instead of walls of prose.

---

## 2. Color Tokens (CSS Custom Properties)

```css
:root {
  color-scheme: dark;

  /* Surfaces (stepped obsidian/charcoal elevation) */
  --bg-canvas: #08090a;
  --bg-subtle: #0d0e11;
  --bg-surface: #121316;
  --bg-surface-hover: #181a1f;
  --bg-elevated: #1c1e24;
  --bg-code: #0b0c0e;

  /* Borders */
  --border-subtle: rgba(255, 255, 255, 0.07);
  --border-default: rgba(255, 255, 255, 0.11);
  --border-strong: rgba(255, 255, 255, 0.18);

  /* Typography */
  --text-primary: #f7f8f8;
  --text-secondary: #a1a6b2;
  --text-tertiary: #6e7380;

  /* Brand & Semantic Accents */
  --accent: #5e6ad2;
  --accent-hover: #717ce4;
  --accent-soft: rgba(94, 106, 210, 0.14);
  --accent-border: rgba(94, 106, 210, 0.36);

  --green: #3ecf8e;
  --green-soft: rgba(62, 207, 142, 0.12);
  --amber: #f5b942;
  --amber-soft: rgba(245, 185, 66, 0.12);
}
```

---

## 3. Typography & Hierarchy

- **UI / Display Font**: `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` (zero mandatory external font blocking; system fallback remains crisp).
- **Monospace Font**: `"JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace` — used strictly for CLI commands, tool names (`subagent_spawn`, `task_create`), branch names (`pi-subagent/sub-1`), and terminal panels.
- **Scale & Tracking**:
  - **Hero H1**: `clamp(38px, 4.8vw, 58px)`, weight `650`, line-height `1.06`, letter-spacing `-0.035em`.
  - **Section H2**: `clamp(26px, 3vw, 36px)`, weight `600`, line-height `1.16`, letter-spacing `-0.025em`.
  - **Card H3**: `17px–19px`, weight `600`, line-height `1.35`, letter-spacing `-0.015em`.
  - **Body / Lede**: Hero lede `17px / 1.65`, standard body `14.5px–15px / 1.68` in `--text-secondary`.
  - **Micro Labels / Eyebrows**: `12px`, monospace or uppercase sans with `0.06em` tracking. **Never shrink readable copy below `12px`.**

---

## 4. Layout, Spacing & Grid

- **Max container width**: `1160px`, horizontal padding `28px` (mobile `18px`).
- **Section rhythm**: `96px` vertical padding between major bands with a subtle `1px` top hairline (`--border-subtle`).
- **Grid discipline**:
  - Hero: 2-column asymmetric grid (`1.05fr 1fr`, gap `48px`), collapsing to 1 column at `<= 960px`.
  - Bento / Capability grids: Maximum **3 columns** (`repeat(3, minmax(0, 1fr))`) or **2 columns** (`repeat(2, minmax(0, 1fr))`) with `16px–20px` gaps. Avoid cramped 4-column prose grids.
- **Sticky Navigation**: Translucent backdrop (`rgba(8, 9, 10, 0.78)` + `backdrop-filter: blur(14px)`), height `64px`, `1px` bottom border, prominent `⭐ Star on GitHub` action button on the right.

---

## 5. Component Patterns

- **Buttons**:
  - Primary: `--accent` fill, `#FFFFFF` text, `8px` radius, subtle top inner highlight `inset 0 1px 0 rgba(255,255,255,0.18)`.
  - Secondary / Ghost: `--bg-surface` fill, `1px solid --border-default`, `--text-primary` text, hover shifts to `--bg-surface-hover` and `--border-strong`.
  - Star CTA: Subtle amber icon (`--amber`) inside a crisp dark pill/button with high legibility.
- **Install Command Bar**: Single-line `--bg-code` bar with `1px solid --border-default`, `$` prompt prefix, `#install-command` code text, and `#copy-install` icon button preserving `main.js` clipboard behavior.
- **Terminal / Pi TUI Preview Card**: Window chrome with muted traffic-light dots + session title bar (`pi · main-session · v4.0.0`), showing a realistic live snapshot of `[SESSION TASK BOARD]` (`T-1 [subagent: sub-1]`), `subagent_spawn(worktree: true)`, and the automatic `followUp` completion callback.
- **Bento Cards**: `12px` radius, `--bg-surface`, `1px solid --border-subtle`, `24px` padding, gentle border brightening on hover (`--border-default`), zero gimmicky bounce animations.
- **Comparison Table**: Clean hairline table comparing `subagent_spawn` vs `codemode` and Current-session decompaction vs SQLite history search.

---

## 6. Accessibility & Functional Contracts

- Maintain visible `:focus-visible` ring (`2px solid var(--accent)`, `outline-offset: 3px`) and a `.skip-link` for keyboard navigation.
- Preserve DOM IDs required by `github-page/main.js` and `tests/site/site.test.ts`:
  - `#copy-install`
  - `#install-command`
  - `#copy-status`
- Preserve public section anchors referenced by `README.md` and external links:
  - `#tasks`, `#subagents`, `#history-retrieval`, `#save-update`, `#architecture`, `#workflow`, `#get-started`.
- Responsive breakpoints: `960px` (tablet/narrow desktop) and `640px` (mobile), zero horizontal overflow at `390px`.
