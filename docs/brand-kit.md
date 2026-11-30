# Caret — Brand Kit

**Brand Guidelines v1.0**

Strategy command center for **AI agents.**

| Meta | Value |
|------|--------|
| **Category** | Developer Tools |
| **Platform** | Cursor API / CLI |
| **Tone** | Precise · Authoritative |

---

## 01 — The Symbol

### The Caret `^`

The caret isn’t just a character — it’s a signal. In computing it marks an insertion point, a prompt for what comes next. In Caret, it marks the place where human strategy meets machine execution.

**Insertion point**  
The `^` marks where input becomes action — where your command enters the system and agents begin to move.

**Upward vector**  
Geometrically, it points up. Direction. Intention. The shape of a decision about to be made.

**CLI heritage**  
Rooted in terminal culture — where builders work close to the machine. Caret speaks that language natively.

**Command notation**  
In regex and shell scripting, `^` means “start here.” In Caret, it means the same thing — your strategy starts here.

---

## 02 — Logo

### Logo system

Three variants for three contexts. The mark is a pentagon — a shield — with the caret at its center. Solid. Grounded. Decisive.

| Variant | Context |
|---------|---------|
| **Primary — Dark** | Full lockup: amber pentagon mark + “Caret” wordmark (DM Serif) on dark navy. |
| **Monospace — Utility** | Mark + `CARET` in mono uppercase on mid charcoal — utility / dense UI. |
| **Primary — Light** | Dark pentagon (black fill) with amber `^` + dark “Caret” wordmark on cream. |
| **Icon mark — Dark** | Icon-only amber pentagon with `^` on dark. |
| **Wordmark variant** | “Caret” with trailing amber `^` integrated into wordmark. |
| **CLI / terminal style** | `$ caret_` with prompt styling and blinking cursor — terminal-native expression. |

**Mark geometry:** pentagon clip-path — apex up, flat base (shield silhouette). Center glyph: `^` in JetBrains Mono, bold, contrasting against mark fill.

---

## 03 — Color

### Palette philosophy

Deep blacks carry the weight of command. Amber signals authority and decision. Cyan traces the path of execution. Everything else is structure.

### Core tokens (CSS)

| Token | Hex | Role |
|-------|-----|------|
| **Void** (`--black`) | `#080810` | Primary background |
| **Command** (`--navy`) | `#0E0E1A` | Surfaces / panels |
| **Charcoal** (`--charcoal`) | `#1A1A2A` | Elevated surfaces |
| **Steel** (`--steel`) | `#2E2E48` | Borders / structure |
| **Muted** (`--muted`) | `#5A5A7A` | Tertiary text / chrome |
| **Ghost** (`--ghost`) | `#9090B0` | Secondary text |
| **Cream** (`--cream`) | `#F0EDE6` | Primary text on dark |
| **White** (`--white`) | `#FAFAF8` | Headlines / high emphasis |
| **Signal** (`--amber`) | `#F0B429` | Primary accent / action |
| **Signal dim** (`--amber-dim`) | `#A87B1A` | Amber secondary |
| **Execute** (`--cyan`) | `#00C8E0` | Active / running |
| **Danger** (`--red`) | `#E84040` | Destructive / errors |

### Featured swatches (marketing set)

| Name | Hex | Role |
|------|-----|------|
| Void | `#080810` | Primary BG |
| Command | `#0E0E1A` | Surface |
| Signal | `#F0B429` | Primary accent |
| Execute | `#00C8E0` | Active / running |
| Output | `#F0EDE6` | Primary text |
| Ghost | `#9090B0` | Secondary text |

---

## 04 — Typography

### Type system

Three typefaces. Each with a distinct role. DM Serif for authority. Epilogue for clarity. JetBrains Mono for precision.

### Fonts (Google Fonts)

```text
https://fonts.googleapis.com/css2?family=DM+Serif+Display:ital@0;1&family=JetBrains+Mono:wght@300;400;600;700&family=Epilogue:wght@300;400;500;700;900&display=swap
```

| Role | Family | Weights | Use | Sizes |
|------|--------|---------|-----|-------|
| **Display** | DM Serif Display | 400, 400 Italic | Headlines, hero | 48–80px |
| **Display italic** | DM Serif Display | Italic | Emphasis, quotes | 36–52px |
| **Body** | Epilogue | 300, 400, 500 | Paragraphs, UI | 14–17px |
| **Mono** | JetBrains Mono | 300, 400, 600, 700 | Code, labels, data | 11–15px |

**CSS variables**

- `--font-display`: `'DM Serif Display', Georgia, serif`
- `--font-body`: `'Epilogue', sans-serif`
- `--font-mono`: `'JetBrains Mono', 'Courier New', monospace`

**Sample body** (for reference):  
Caret is built for builders who think in systems. It brings strategic oversight to AI agent workflows — giving you a single command center to orchestrate, observe, and adapt.

**Sample mono** (for reference):

```text
^ agent.deploy("refactor-agent")
→ STATUS: running · 3 tasks queued
→ LATENCY: 142ms · TOKENS: 1.2k
```

---

## 05 — Voice & tone

### Brand voice

Caret speaks like a seasoned operator. Precise. No filler. Confident without arrogance. It assumes you know what you’re doing — and helps you do it better.

### Do

- **Be direct and declarative** — e.g. *“Deploy three agents. Monitor for drift. Abort on failure.”*
- **Use active voice** — agents act; they don’t “get activated.” *“Caret dispatches your agents. You watch them work.”*
- **Speak the language of strategy and systems** — *“Orchestrate. Observe. Adapt.”*
- **Short, punchy UI copy** — *“^ Run task”* not *“Click here to execute the selected task.”*

### Don’t

- **Buzzword AI language** — no *“leverage cutting-edge intelligence”* or *“empower your workflow.”*
- **Explain the obvious** — no *“Welcome! To get started, click the button below.”*
- **Playful or whimsical** — this is a command center: no emojis, no *“Let’s go! 🚀”*, no casual filler.
- **Hedge unnecessarily** — not *“might”* or *“could potentially”*; say what it does.

---

## 06 — UI patterns

### Components philosophy

Every element signals function before form. Amber acts. Cyan runs. Ghost is idle. Structure is always visible — never decorative.

### Buttons

| Variant | Style |
|---------|--------|
| **Primary** | Amber fill, dark text; hover brightens toward `#FFD060`. |
| **Ghost** | Transparent, cream text, `steel` border; hover amber border + amber text. |
| **Danger** | Transparent, red text, subtle red border (`rgba(232,64,64,0.3)`). |
| **Icon** | Charcoal background, compact padding. |

**Label treatment:** mono, uppercase, letter-spacing ~`0.15em`, ~11px.

### Command input

- Field: charcoal bg, steel border, mono ~12px, cream text; **focus** border → amber.
- Adjacent **RUN** (or equivalent): amber fill, dark mono label.
- Helper: mono ~10px, muted — *“USE NATURAL LANGUAGE OR CLI SYNTAX”*.

### Agent task cards

- Background: charcoal; border: steel; **left accent**: 3px amber.
- Title: mono, semibold, white.
- Status pills:
  - **Running:** cyan tint bg/border, cyan label (e.g. `● running`).
  - **Queued:** amber tint bg/border, amber label (e.g. `◌ queued`).
  - **Done:** muted/ghost styling (e.g. `✓ done`).
- Description line: small mono, muted — tool, path, timing, tokens.

### Terminal output

- Background: near-black (`#050508`); border steel; mono ~12px.
- Semantics: muted base lines; **prompt** amber; **command** cream; **output** cyan; **comments** steel-toned.

---

## 07 — Design principles

### How it should feel

1. **Sparse by default** — Every element earns its place. If removing it doesn’t break understanding, remove it. White space is structure, not emptiness.
2. **Status is sacred** — The operator always knows what’s running. State is never hidden. Amber = attention. Cyan = active. Ghost = idle. No ambiguity.
3. **Depth, not decoration** — Visual layers represent information layers. A card in front of a card means containment. Color depth means data depth. Nothing is arbitrary.
4. **CLI-first DNA** — The GUI is a wrapper around CLI logic. Every UI action maps to a command. Power users can always drop into the terminal and find the same world.
5. **Motion with purpose** — Animate state changes, not flourishes. A task starting should move — but a page loading shouldn’t bounce. Movement signals meaning.
6. **Trust the operator** — No confirmation dialogs for reversible actions. No tooltips for obvious buttons. The interface assumes competence and rewards expertise.

---

## Environment & motion notes

- **Page chrome:** dark base (`Void`), section dividers `1px` steel.
- **Hero texture (optional):** subtle grid (`steel` lines, ~60px), low opacity, radial mask — atmospheric only.
- **Caret blink (terminal):** step-end ~1.2s infinite for cursor glyph when mimicking CLI.

---

*Brand Guidelines v1.0 — Strategy Command Center for AI Agents*
