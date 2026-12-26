# Brief: portfolio site for Tzeentchnet

Build a static, single-page portfolio for GitHub Pages at https://tzeentchnet.github.io/. It showcases one developer's public Git projects, organised by type. The developer writes static recompilations of old console games, Blender importers for game formats, Unreal Engine plugins and modding tools. GitHub bio: "Creator, developer, tools programmer."

Visitors are modders, 3D artists and retro game fans who mostly arrive from a link. They want to find "is there an importer or port for my game?" within seconds, then reach the repo or its download.

## Files
Write exactly three files: `index.html`, `styles.css`, `app.js`. Plain HTML, CSS and JavaScript (ES module), no framework, no build step, no libraries. All paths relative. These exist already and you must not rewrite them:
- `data/projects.json`: the content. Fetch it at runtime and render from it. The complete current file is included below so you know its exact shape and content. It gets refreshed by a script, so never hard-code project names, counts or years into the HTML or JS; compute them.
- `assets/img/*.webp`: the screenshots it references.

## Style direction
Two screenshots of the reference, https://zicore.dev/, are attached. Take its spirit: a calm dark page, one large confident grotesk headline, lots of air, hairline rules instead of boxes, a small coloured dot plus word for the project type, a compact scannable index, and one playful live canvas strip under the headline. Do not copy it: no sand simulation, no Archivo, no copied text, not its gold accent or exact palette. This must read as its own site.

- Typeface: "Hanken Grotesk" variable (Google Fonts, display=swap) with a system fallback. "JetBrains Mono" only where real code-like values appear (release tags, the hex in the hero). No monospace labels as decoration, no all-caps eyebrow labels.
- Dark theme by default with a light theme toggle that is remembered. Dark ground is a warm near-black, not blue. One accent, a burnt orange. Each of the four types gets its own muted hue, tuned for contrast in both themes.
- No gradients on text, no glow, no glassmorphism, no cards with a coloured left border, no emoji.

## Hero
Headline, one or two sentences of plain copy with computed counts, two actions (browse projects, GitHub profile). Below it, a full-width canvas strip about 260px high that is the site's signature: raw bytes turning into a 3D model. Rows of dim hex drift in from the left and, across a moving threshold, become vertices that lock into a slowly rotating low-poly wireframe on the right. Define 3 original procedural models in code (for example a prop fighter, a walker mech, a tank), generic shapes only.
Toolbar over the strip: choose model, choose display (Points, Wire, Solid), a "PS1 jitter" toggle that snaps vertices to a coarse grid with affine-style wobble, and pause. Dragging rotates the model with mouse or touch without blocking vertical page scrolling. 2D canvas only. It must hold 60fps on a laptop, stop when off-screen or the tab is hidden, handle devicePixelRatio and resize, and honour prefers-reduced-motion by showing one finished still frame with animation paused.

## Page structure
1. Header: name, links to each type section, GitHub link, theme toggle. On narrow screens it must stay usable without a hamburger if possible.
2. Hero.
3. Selected work: projects with a `featured` number, in that order. Two columns on desktop. Large image, title, type dot, subtitle, blurb, tags, actions. If a project has several images, show a thumbnail row that swaps the main one. Some featured projects have no images: design a good typographic cover for them built from their own title and type colour, so they look intended, not broken.
4. All projects, grouped by type, in the order of `types`. Each group has a heading, a count and a one-line description you write. Rows are compact: small thumbnail (or typographic tile), title, subtitle, tags, last updated month, stars if above 0, release tag. Above the groups: a search field and filter chips by type, plus sort (recently updated, most stars, name). Search matches title, subtitle, blurb, tags and repo id. Filter state lives in the URL query so it can be shared. Show a clear empty state with a reset.
5. About: two or three plain sentences, the bio, a link to GitHub. State once, clearly, that recomps and importers contain no game files and need the visitor's own copy, and that game names belong to their owners. Do not invent biography, location, employment, contact details or social links.
6. Footer: short, with a credit line that the design is inspired by zicore.dev, linked.

Actions per project: "View on GitHub" always; "Download <tag>" linking to `release.url` when `release` is set. If `forkOf` is set, show "Fork of <name>" linked, visible and not hidden in a tooltip.

## Quality bar
- Works from 320px to 1920px with no horizontal scroll. Touch targets at least 40px.
- Semantic landmarks, one h1, skip link, visible focus, full keyboard use, aria-pressed on toggles, a polite live region for result counts, WCAG AA contrast in both themes.
- Images: width/height attributes, lazy loading below the fold, `alt` from the data. Never crop a render so hard that its subject is lost.
- Escape all data you insert: build DOM nodes or set textContent, never concatenate data into innerHTML. Links that leave the site need rel="noopener".
- Set the theme before first paint. Include title, meta description, canonical, Open Graph tags, theme-color and an inline SVG favicon.
- If the fetch fails or JavaScript is off, show a useful message with a link to https://github.com/Tzeentchnet?tab=repositories.
- Copy is plain and specific. No marketing superlatives, no em dashes.
- No trackers, no cookies.
