# Portfolio — Shaiba Imane

Front-end developer portfolio: a scrapbook you scroll sideways, project folders that stack like file dividers, and side quests bound in a ring binder you can leaf through.

**Live site → [shaiba-imane.vercel.app](https://shaiba-imane.vercel.app)**

## Highlights

- **No framework, no build step**: semantic HTML, CSS and native ES modules. GSAP drives the home and works scroll scenes.
- **Content from a headless CMS**: projects and side quests come from Sanity; adding one needs no code change.
- **Hand-built ring binder**: pages turned by drag, swipe, wheel, click or keyboard, one page at a time on phones, tested on WebKit and Chromium.
- **Design fidelity**: design tokens mirror the Figma variables; layouts scale from one reference grid.
- **Accessibility**: skip links, visible focus, keyboard navigation, alternative texts, `prefers-reduced-motion` respected, sound can be switched off.
- **Privacy**: no cookie, no analytics, no form. Only functional preferences are kept in the browser.
- **Bilingual interface**: French and English.

## Structure

```
index.html          home, horizontal scrapbook
works.html          projects, stacked folders (Sanity `projet`)
quests.html         side quests, ring binder (Sanity `quest`)
quest.html          one quest in detail (?q=<slug>)
legal.html          legal notice, privacy (GDPR), accessibility, credits

css/tokens.css      design tokens = Figma variables
css/base.css        fonts, reset, utilities
css/components.css  header, dock and other shared pieces
css/<page>.css      one stylesheet per page (reliure.css = the binder)

js/sanity.js        read-only Sanity client and image URLs
js/home.js          horizontal scroll and motion of the home page
js/works.js         project folders and their scroll animation
js/reliure.js       the ring binder
js/quest.js         quest detail page
js/mockups.js       device mock-ups shared by the binder and the detail page
js/i18n.js          French / English
js/sound.js         interface sounds
js/buddy.js         Pix, the pixel folder mini game

studio/             Sanity Studio (schemas `projet` and `quest`)
```

## Run locally

A local server is required (ES modules and the Sanity requests need an http origin):

```bash
python3 -m http.server 8765
```

Then open <http://127.0.0.1:8765>. Content editing: `cd studio && npm install && npm run dev`.

## Deployment

Every push to `main` is deployed by Vercel. The Studio and local environment files are never deployed.

## Credits and rights

Design and development: **Shaiba Imane**. All rights reserved. Third-party credits (typefaces, libraries) are listed on the [legal page](https://shaiba-imane.vercel.app/legal.html).
